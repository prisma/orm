import { compareCodeUnits } from '@internal/contract/hashing-utils';
import {
  type ContractEmbedRelation,
  type ContractField,
  type ContractModel,
  type ContractReferenceRelation,
  type ContractValueObject,
  type ContractValueObjectField,
  type CrossReference,
  crossRef,
} from '@internal/contract/types';
import { resolveToOneRelationNullable } from '@internal/contract-authoring';
import {
  DOCUMENT_ID,
  MONGO_OBJECTID_CODEC_ID,
  type MongoDocumentFields,
  type MongoModelStorage,
  type UnmappedDocumentFields,
  unsupportedStoredNameReason,
} from '@internal/mongo-contract';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  type BuildRefusal,
  modelFieldKey,
  type RelationKey,
  type RestatedFieldDifference,
  valueObjectFieldKey,
} from './build-refusals';
import type {
  ContractDefinition,
  FieldNode,
  ModelNode,
  ReferenceRelationNode,
  RelationNode,
  UnmappedFieldNode,
  ValueObjectNode,
} from './contract-definition';
import { defineOwn, ownEntry } from './own-keys';
import { storedMembersOf } from './stored-members';

export function storedNameOf(field: FieldNode): string {
  return field.storedName ?? field.fieldName;
}

/** The name documents store `fieldName` under, or `fieldName` itself when the fields do not declare it. */
export function storedFieldNameIn(fields: readonly FieldNode[], fieldName: string): string {
  const field = fields.find((candidate) => candidate.fieldName === fieldName);
  return field === undefined ? fieldName : storedNameOf(field);
}

function fieldWithoutValueSet(field: FieldNode): Omit<ContractField, 'valueSet'> {
  return { type: field.type, nullable: field.nullable, many: field.many };
}

/** A model's fields. A field an enum types refers to the domain enum. */
function buildFields(
  fields: readonly FieldNode[],
  namespaceId: string,
): Record<string, ContractField> {
  return Object.fromEntries(
    fields.map((field) => [
      field.fieldName,
      {
        ...fieldWithoutValueSet(field),
        ...ifDefined(
          'valueSet',
          field.enumName === undefined
            ? undefined
            : ({
                plane: 'domain',
                entityKind: 'enum',
                namespaceId,
                entityName: field.enumName,
              } as const),
        ),
      },
    ]),
  );
}

/** A value object's members. A value object is a storage entity, and storage never refers to the domain plane, so a member an enum types refers to the enum's storage value set. */
function buildValueObjectMembers(
  fields: readonly FieldNode[],
  namespaceId: string,
): Record<string, ContractValueObjectField> {
  return Object.fromEntries(
    fields.map((field) => [
      field.fieldName,
      {
        ...fieldWithoutValueSet(field),
        ...ifDefined(
          'valueSet',
          field.enumName === undefined
            ? undefined
            : ({
                plane: 'storage',
                entityKind: 'valueSet',
                namespaceId,
                entityName: field.enumName,
              } as const),
        ),
      },
    ]),
  );
}

/** The `_id` MongoDB adds to the documents of a model that has none. */
const ADDED_DOCUMENT_ID: UnmappedFieldNode = {
  storedName: DOCUMENT_ID,
  type: { kind: 'scalar', codecId: MONGO_OBJECTID_CODEC_ID },
  nullable: false,
  many: false,
};

/** What every document of `base` holds under `storedName`: a field, an embedded model, or nothing. */
function heldByBase(
  base: ModelNode,
  storedName: string,
): UnmappedFieldNode | 'embeddedModel' | undefined {
  const member = storedMembersOf(base).find((each) => each.storedName === storedName);
  if (member?.kind === 'embed') return 'embeddedModel';
  if (member?.kind === 'field') return { ...member.field, storedName };
  return (
    base.unmappedFields?.find((each) => each.storedName === storedName) ??
    (storedName === DOCUMENT_ID ? ADDED_DOCUMENT_ID : undefined)
  );
}

/**
 * The stored fields of each root model and variant that no field of the model maps, by model name. A variant's leave out those that say the same as its base, and one that says something else is refused.
 */
export function buildUnmappedFields(
  models: readonly ModelNode[],
  namespaceId: string,
  refusals: BuildRefusal[],
): UnmappedDocumentFields {
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  const unmapped: Record<string, MongoDocumentFields> = {};
  for (const model of models) {
    const { modelName, unmappedFields = [] } = model;
    if (unmappedFields.length === 0) continue;
    if (model.owner !== undefined || (model.base === undefined && !model.collection)) {
      throw new InvariantError(
        `Model "${modelName}" has no collection and no base, so a source cannot give it unmapped fields`,
      );
    }
    if (unmappedFields.some(({ storedName, many }) => storedName === DOCUMENT_ID && many)) {
      throw new InvariantError(
        `Model "${modelName}" has an unmapped "_id" that is a list, which MongoDB does not allow`,
      );
    }
    const base = model.base === undefined ? undefined : modelsByName.get(model.base.model);
    const mapped = new Set(storedMembersOf(model).map(({ storedName }) => storedName));
    const fields = unmappedFields.filter((field) => {
      const { storedName } = field;
      if (mapped.has(storedName)) return false;
      const held = base && heldByBase(base, storedName);
      if (base === undefined || held === undefined) return true;
      const differences =
        held === 'embeddedModel' ? (['type'] as const) : storedFieldDifferences(field, held);
      if (differences.length > 0) {
        refusals.push({
          kind: 'restatedBaseFieldDiffers',
          key: modelFieldKey(modelName, storedName),
          baseModel: base.modelName,
          differences,
        });
      }
      return false;
    });
    for (const { storedName } of fields) {
      const reason = unsupportedStoredNameReason(storedName);
      if (reason === undefined) continue;
      const key = modelFieldKey(modelName, storedName);
      refusals.push({ kind: 'storedNameUnsupported', key, reason });
    }
    defineOwn(
      unmapped,
      modelName,
      buildValueObjectMembers(
        fields.map(({ storedName, ...field }) => ({ fieldName: storedName, ...field })),
        namespaceId,
      ),
    );
  }
  return unmapped;
}

function buildStorageFields(
  modelName: string,
  fields: readonly FieldNode[],
  refusals: BuildRefusal[],
): Record<string, { readonly field: string }> {
  const storageFields: Record<string, { readonly field: string }> = {};
  const fieldsByStoredName = new Map<string, string>();
  for (const field of fields) {
    const { fieldName } = field;
    const key = modelFieldKey(modelName, fieldName);
    const storedName = storedNameOf(field);
    const unsupported = unsupportedStoredNameReason(storedName);
    if (unsupported !== undefined) {
      refusals.push({ kind: 'storedNameUnsupported', key, reason: unsupported });
    }
    const firstField = fieldsByStoredName.get(storedName);
    if (firstField !== undefined) {
      refusals.push({ kind: 'storedNameDuplicate', key, storedName, firstField });
      continue;
    }
    fieldsByStoredName.set(storedName, fieldName);
    defineOwn(storageFields, fieldName, { field: storedName });
  }
  return storageFields;
}

function refuseUnsupportedStorageRelations(model: ModelNode, refusals: BuildRefusal[]): void {
  for (const [relation, { field }] of Object.entries(model.storageRelations ?? {})) {
    const reason = unsupportedStoredNameReason(field);
    if (reason !== undefined) {
      refusals.push({
        kind: 'storedNameUnsupported',
        key: { kind: 'relation', model: model.modelName, relation },
        reason,
      });
    }
  }
}

function toOneRelationNullable(
  key: RelationKey,
  relation: ReferenceRelationNode,
  fields: readonly FieldNode[],
  refusals: BuildRefusal[],
): boolean {
  const ownsForeignKey = relation.cardinality !== '1:1';
  const localFields: FieldNode[] = [];
  if (ownsForeignKey) {
    for (const fieldName of relation.on.localFields) {
      const localField = fields.find((field) => field.fieldName === fieldName);
      if (localField === undefined) {
        refusals.push({ kind: 'relationLocalFieldUnknown', key, fieldName });
        return relation.nullable ?? false;
      }
      localFields.push(localField);
    }
  }
  const { nullable, contradiction } = resolveToOneRelationNullable({
    declaredNullable: relation.nullable,
    localFieldNullability: localFields.map((localField) => localField.nullable === true),
    ownsReference: ownsForeignKey,
  });
  if (contradiction !== undefined) {
    refusals.push({ kind: 'relationNullability', key, ownsForeignKey, contradiction });
  }
  return nullable;
}

function buildRelation(
  model: ModelNode,
  relation: RelationNode,
  namespaceId: string,
  refusals: BuildRefusal[],
): ContractEmbedRelation | ContractReferenceRelation {
  const to = crossRef(relation.toModel, namespaceId);
  if (relation.on === undefined) {
    return { to, cardinality: relation.cardinality };
  }
  if (relation.cardinality === '1:N') {
    return { to, cardinality: '1:N', on: relation.on };
  }
  const key = {
    kind: 'relation',
    model: model.modelName,
    relation: relation.relationName,
  } as const;
  return {
    to,
    cardinality: relation.cardinality,
    nullable: toOneRelationNullable(key, relation, model.fields, refusals),
    on: relation.on,
  };
}

export function buildValueObjects(
  valueObjects: readonly ValueObjectNode[] | undefined,
  namespaceId: string,
  refusals: BuildRefusal[],
): Record<string, ContractValueObject> {
  const builtValueObjects: Record<string, ContractValueObject> = {};

  for (const valueObject of valueObjects ?? []) {
    if (Object.hasOwn(builtValueObjects, valueObject.name)) {
      refusals.push({
        kind: 'duplicateValueObject',
        key: { kind: 'valueObject', valueObject: valueObject.name },
      });
      continue;
    }
    for (const field of valueObject.fields) {
      if (field.storedName !== undefined) {
        refusals.push({
          kind: 'valueObjectFieldStoredName',
          key: valueObjectFieldKey(valueObject.name, field.fieldName),
        });
      }
    }
    defineOwn(builtValueObjects, valueObject.name, {
      fields: buildValueObjectMembers(valueObject.fields, namespaceId),
    });
  }

  return builtValueObjects;
}

/**
 * Refuses a variant field stored under a name another field of its base is stored under. A variant's documents hold its base's fields too, so the two would overwrite each other, the discriminator included. A variant that restates a base field under the same name restates that field.
 */
function restatementDifferences(
  variantField: FieldNode,
  baseField: FieldNode,
): RestatedFieldDifference[] {
  return [
    ...(storedNameOf(variantField) === storedNameOf(baseField) ? [] : (['storedName'] as const)),
    ...storedFieldDifferences(variantField, baseField),
  ];
}

type StoredFieldNode = Pick<FieldNode, 'type' | 'enumName' | 'nullable' | 'many'>;

function storedFieldDifferences(a: StoredFieldNode, b: StoredFieldNode): RestatedFieldDifference[] {
  const differences: RestatedFieldDifference[] = [];
  if (canonicalStringify([a.type, a.enumName]) !== canonicalStringify([b.type, b.enumName])) {
    differences.push('type');
  }
  if (a.nullable !== b.nullable) differences.push('nullable');
  if (canonicalStringify(a.many) !== canonicalStringify(b.many)) {
    differences.push('many');
  }
  return differences;
}

/**
 * A variant's documents hold its base's fields too, and its collection's validator is written from the base. A variant field may restate a base field only exactly, may not take a stored name a different base field uses, and may not be stored as `_id` when its base declares no id.
 */
function checkFieldsAgainstBase(
  variant: ModelNode,
  models: readonly ModelNode[],
  refusals: BuildRefusal[],
): void {
  if (variant.base === undefined) return;
  const baseName = variant.base.model;
  const base = models.find((model) => model.modelName === baseName);
  if (base === undefined) return;
  const baseFieldsByName = new Map(base.fields.map((field) => [field.fieldName, field]));
  const baseFieldsByStoredName = new Map(base.fields.map((field) => [storedNameOf(field), field]));
  for (const field of variant.fields) {
    const key = modelFieldKey(variant.modelName, field.fieldName);
    const restated = baseFieldsByName.get(field.fieldName);
    if (restated !== undefined) {
      const differences = restatementDifferences(field, restated);
      if (differences.length > 0) {
        refusals.push({ kind: 'restatedBaseFieldDiffers', key, baseModel: baseName, differences });
      }
      continue;
    }
    const storedName = storedNameOf(field);
    const baseField = baseFieldsByStoredName.get(storedName);
    if (baseField === undefined) {
      if (storedName === DOCUMENT_ID) {
        refusals.push({ kind: 'documentIdOnVariant', key, baseModel: baseName });
      }
      continue;
    }
    refusals.push({
      kind: 'storedNameSharedWithBase',
      key,
      storedName,
      baseModel: baseName,
      baseField: baseField.fieldName,
    });
  }
}

/**
 * Each model of the contract. `variantValues` holds each accepted variant's discriminator value as its base's field stores it; a base lists those variants.
 */
export function buildModels(input: {
  readonly models: readonly ModelNode[];
  readonly variantValues: ReadonlyMap<string, string>;
  readonly unmappedFields: UnmappedDocumentFields;
  readonly namespaceId: string;
  readonly refusals: BuildRefusal[];
}): Record<string, ContractModel<MongoModelStorage>> {
  const { models, variantValues, unmappedFields, namespaceId, refusals } = input;
  const builtModels: Record<string, ContractModel<MongoModelStorage>> = {};

  for (const model of models) {
    const { modelName } = model;
    if (Object.hasOwn(builtModels, modelName)) {
      refusals.push({ kind: 'duplicateModel', key: { kind: 'model', model: modelName } });
      continue;
    }

    checkFieldsAgainstBase(model, models, refusals);
    refuseUnsupportedStorageRelations(model, refusals);
    const unmappedNames = Object.keys(ownEntry(unmappedFields, modelName) ?? {}).sort(
      compareCodeUnits,
    );
    const storage = {
      ...(model.collection ? { collection: model.collection } : {}),
      fields: buildStorageFields(modelName, model.fields, refusals),
      ...(model.storageRelations ? { relations: model.storageRelations } : {}),
      ...(unmappedNames.length > 0 ? { unmappedFields: unmappedNames } : {}),
    };

    const variants =
      model.discriminator === undefined
        ? undefined
        : models.flatMap((variant) => {
            const value = variantValues.get(variant.modelName);
            return variant.base?.model === modelName && value !== undefined
              ? [[value, crossRef(variant.modelName, namespaceId)] as const]
              : [];
          });

    defineOwn(builtModels, modelName, {
      fields: buildFields(model.fields, namespaceId),
      relations: Object.fromEntries(
        (model.relations ?? []).map((relation) => [
          relation.relationName,
          buildRelation(model, relation, namespaceId, refusals),
        ]),
      ),
      storage,
      ...(model.owner ? { owner: model.owner } : {}),
      ...(model.base ? { base: crossRef(model.base.model, namespaceId) } : {}),
      ...(model.discriminator ? { discriminator: { field: model.discriminator.field } } : {}),
      ...(variants === undefined ? {} : { variants: Object.fromEntries(variants) }),
    });
  }

  return builtModels;
}

export function buildRoots(
  definition: ContractDefinition,
  models: readonly ModelNode[],
  namespaceId: string,
): Record<string, CrossReference> {
  if (definition.roots !== undefined) {
    return Object.fromEntries(
      Object.entries(definition.roots).map(([rootName, modelName]) => [
        rootName,
        crossRef(modelName, namespaceId),
      ]),
    );
  }
  const roots: Record<string, CrossReference> = {};
  for (const model of models) {
    if (!model.collection || model.owner || model.base) continue;
    defineOwn(roots, model.collection, crossRef(model.modelName, namespaceId));
  }
  return roots;
}

/** Refuses each name of the definition that cannot be an object's own key: the name of a model, value object, field, relation, enum, collection or root. */
export function refuseUnsupportedNames(
  definition: ContractDefinition,
  refusals: BuildRefusal[],
): void {
  const unsupported = (name: string) => unsupportedStoredNameReason(name) !== undefined;
  for (const model of definition.models) {
    if (unsupported(model.modelName)) {
      refusals.push({
        kind: 'nameUnsupported',
        key: { kind: 'model', model: model.modelName },
        subject: 'model',
        name: model.modelName,
      });
    }
    for (const field of model.fields) {
      if (unsupported(field.fieldName)) {
        refusals.push({
          kind: 'nameUnsupported',
          key: modelFieldKey(model.modelName, field.fieldName),
          subject: 'field',
          name: field.fieldName,
        });
      }
    }
    for (const relation of model.relations ?? []) {
      if (unsupported(relation.relationName)) {
        refusals.push({
          kind: 'nameUnsupported',
          key: { kind: 'relation', model: model.modelName, relation: relation.relationName },
          subject: 'relation',
          name: relation.relationName,
        });
      }
    }
    if (model.collection !== undefined && unsupported(model.collection)) {
      refusals.push({
        kind: 'nameUnsupported',
        key: { kind: 'collectionSettings', model: model.modelName },
        subject: 'collection',
        name: model.collection,
      });
    }
  }
  for (const valueObject of definition.valueObjects ?? []) {
    if (unsupported(valueObject.name)) {
      refusals.push({
        kind: 'nameUnsupported',
        key: { kind: 'valueObject', valueObject: valueObject.name },
        subject: 'valueObject',
        name: valueObject.name,
      });
    }
    for (const field of valueObject.fields) {
      if (unsupported(field.fieldName)) {
        refusals.push({
          kind: 'nameUnsupported',
          key: valueObjectFieldKey(valueObject.name, field.fieldName),
          subject: 'valueObjectField',
          name: field.fieldName,
        });
      }
    }
  }
  for (const [enumName, handle] of Object.entries(definition.enums ?? {})) {
    for (const name of new Set([enumName, handle.enumName])) {
      if (unsupported(name)) {
        refusals.push({
          kind: 'nameUnsupported',
          key: { kind: 'enum', enumName },
          subject: 'enum',
          name,
        });
      }
    }
  }
  for (const [rootName, modelName] of Object.entries(definition.roots ?? {})) {
    if (unsupported(rootName)) {
      refusals.push({
        kind: 'nameUnsupported',
        key: { kind: 'model', model: modelName },
        subject: 'root',
        name: rootName,
      });
    }
  }
}
