import type {
  ContractField,
  ContractFieldType,
  ContractModel,
  ContractValueObjectField,
  ValueSetRef,
} from '@internal/contract/types';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { collectionRootModelsOf, type StoredModel } from './collection-root-models';
import type { MongoModelStorage } from './contract-types';
import { isSameStoredField, normalMongoDocumentShapes } from './normal-form';
import { isEmbedRelation } from './relation-fields';
import {
  DOCUMENT_ID,
  ownEmbedStoredNamesOf,
  ownStoredNameOf,
  ownStoredNamesOf,
} from './stored-names';

/** Fields keyed by the name documents store them under. */
export type MongoDocumentFields = Readonly<Record<string, MongoDocumentField>>;

/** The fields a variant adds to those of its base. */
export type MongoDocumentVariant = { readonly fields: MongoDocumentFields };

/** One kind of document. `discriminator` is the stored name of the field that tells its variants apart, and `variants` is keyed by that field's value. */
export type MongoDocumentShape = { readonly fields: MongoDocumentFields } & (
  | {
      readonly discriminator: string;
      readonly variants: Readonly<Record<string, MongoDocumentVariant>>;
    }
  | { readonly discriminator?: never; readonly variants?: never }
);

/** The type of a field that holds an embedded model, written in place. */
export type MongoDocumentType = { readonly kind: 'document' } & MongoDocumentShape;

/** A field of a stored document: a value object's field in storage, or an embedded model. */
export type MongoDocumentField = Omit<ContractValueObjectField, 'type'> & {
  readonly type: ContractFieldType | MongoDocumentType;
};

export type DocumentModel = Pick<
  ContractModel<MongoModelStorage>,
  'fields' | 'relations' | 'discriminator' | 'variants' | 'storage'
>;

type DocumentModels = Readonly<Record<string, DocumentModel>>;

/** The fields documents of a root model or variant store that no field of the model maps, by model name and then by stored name. */
export type UnmappedDocumentFields = Readonly<Record<string, MongoDocumentFields>>;

/** The `_id` MongoDB adds to a document inserted without one. */
const ADDED_DOCUMENT_ID: MongoDocumentField = {
  type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
  nullable: false,
};

function modelIn(models: DocumentModels, name: string): DocumentModel | undefined {
  return Object.hasOwn(models, name) ? models[name] : undefined;
}

function storageValueSetOf({
  namespaceId,
  entityName,
  spaceId,
}: ValueSetRef): NonNullable<MongoDocumentField['valueSet']> {
  return {
    plane: 'storage',
    entityKind: 'valueSet',
    namespaceId,
    entityName,
    ...ifDefined('spaceId', spaceId),
  };
}

/** Names each property, so that one added to a domain field later reaches storage only on purpose. */
function storedField({ type, nullable, many, dict, valueSet }: ContractField): MongoDocumentField {
  return {
    type,
    nullable,
    ...ifDefined('many', many),
    ...(dict ? { dict } : {}),
    ...ifDefined('valueSet', valueSet === undefined ? undefined : storageValueSetOf(valueSet)),
  };
}

function storedNameIn(storedNames: Readonly<Record<string, string>>, name: string): string {
  const storedName = storedNames[name];
  assertDefined(storedName, `"${name}" has a stored name`);
  return storedName;
}

/** Why a model's documents have no finite shape: `model` is embedded inside itself. */
export interface ModelInsideItself {
  readonly kind: 'containsItself';
  readonly model: string;
}

/** The own fields and embedded models of `modelName`, and its `unmapped` fields, leaving out those `base` already has. `containers` are the models it is embedded in, outermost first. */
function storedFieldsOf(
  modelName: string,
  model: DocumentModel,
  models: DocumentModels,
  {
    base,
    containers = [],
    unmapped = {},
  }: {
    readonly base?: DocumentModel;
    readonly containers?: readonly string[];
    readonly unmapped?: UnmappedDocumentFields;
  } = {},
): Result<MongoDocumentFields, ModelInsideItself> {
  if (containers.includes(modelName)) return notOk({ kind: 'containsItself', model: modelName });
  const storedNames = ownStoredNamesOf(model);
  const embedStoredNames = ownEmbedStoredNamesOf(model);
  const fields: (readonly [string, MongoDocumentField])[] = [
    ...Object.entries((Object.hasOwn(unmapped, modelName) ? unmapped[modelName] : undefined) ?? {}),
    ...Object.entries(model.fields)
      .filter(([name]) => base === undefined || !Object.hasOwn(base.fields, name))
      .map(([name, field]) => [storedNameIn(storedNames, name), storedField(field)] as const),
  ];
  for (const [name, relation] of Object.entries(model.relations)) {
    if (!isEmbedRelation(relation)) continue;
    if (base !== undefined && Object.hasOwn(base.relations, name)) continue;
    const embeddedName = relation.to.model;
    const embedded = modelIn(models, embeddedName);
    assertDefined(embedded, `Embedded model "${embeddedName}" is missing`);
    const embeddedFields = storedFieldsOf(embeddedName, embedded, models, {
      containers: [...containers, modelName],
    });
    if (!embeddedFields.ok) return embeddedFields;
    fields.push([
      storedNameIn(embedStoredNames, name),
      {
        nullable: true,
        type: { kind: 'document', fields: embeddedFields.value },
        ...(relation.cardinality === '1:N' ? { many: { elementNullable: false } } : {}),
      },
    ]);
  }
  return ok(Object.fromEntries(fields));
}

/** `fields` with the `_id` every document has: the one MongoDB adds when `model` declares none, and never absent when an embedded model is stored there. */
function withDocumentId(model: DocumentModel, fields: MongoDocumentFields): MongoDocumentFields {
  if (Object.values(ownStoredNamesOf(model)).includes(DOCUMENT_ID)) return fields;
  const { [DOCUMENT_ID]: id = ADDED_DOCUMENT_ID, ...others } = fields;
  return { [DOCUMENT_ID]: { ...id, nullable: false }, ...others };
}

/** The shape of the documents of root model `modelName` as its models declare them, in their order, with their `unmapped` fields, or the model in them that is embedded inside itself. A variant leaves out only the fields its base has by the same field name. */
export function declaredDocumentShapeOf(
  models: DocumentModels,
  modelName: string,
  unmapped: UnmappedDocumentFields = {},
): Result<MongoDocumentShape, ModelInsideItself> {
  const model = modelIn(models, modelName);
  assertDefined(model, `Root model "${modelName}" is missing`);
  const ownFields = storedFieldsOf(modelName, model, models, { unmapped });
  if (!ownFields.ok) return ownFields;
  const fields = withDocumentId(model, ownFields.value);
  if (model.discriminator === undefined || model.variants === undefined) return ok({ fields });
  const variants: (readonly [string, MongoDocumentVariant])[] = [];
  for (const [value, { model: variantName }] of Object.entries(model.variants)) {
    const variant = modelIn(models, variantName);
    assertDefined(variant, `Variant model "${variantName}" of "${modelName}" is missing`);
    const variantFields = storedFieldsOf(variantName, variant, models, { base: model, unmapped });
    if (!variantFields.ok) return variantFields;
    variants.push([value, { fields: variantFields.value }]);
  }
  return ok({
    fields,
    discriminator: ownStoredNameOf(model, model.discriminator.field),
    variants: Object.fromEntries(variants),
  });
}

/** The value of `result`, for a caller that no model embedded inside itself may reach. */
export function withoutModelInsideItself<T>(result: Result<T, ModelInsideItself>): T {
  if (result.ok) return result.value;
  throw new InvariantError(
    `Model "${result.failure.model}" is embedded inside itself, so its documents have no end`,
  );
}

/** `document` without the variant fields that only restate a stored field of the base, such as an `_id` the base leaves to MongoDB. */
export function withoutRestatedFields(document: MongoDocumentShape): MongoDocumentShape {
  if (document.variants === undefined) return document;
  const restates = (name: string, field: MongoDocumentField): boolean => {
    const base = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
    return base !== undefined && isSameStoredField(base, field);
  };
  const variants = Object.entries(document.variants).map(
    ([value, { fields }]) =>
      [
        value,
        {
          fields: Object.fromEntries(
            Object.entries(fields).filter(([name, field]) => !restates(name, field)),
          ),
        },
      ] as const,
  );
  return { ...document, variants: Object.fromEntries(variants) };
}

/**
 * The shapes of the documents each collection holds, keyed by collection name, in the form storage records: one entry per kind of root document, whatever the collection's control policy. Two root models stored alike give one entry, and the order of models and variants does not matter. A collection that stores no root model is absent. `unmapped` gives the stored fields that no field of a model maps; a contract also lists their names in `storage.unmappedFields` of the model.
 *
 * Throws an `InvariantError` for a model embedded inside itself. The contract builder refuses one, so only a contract stored by 8.0.1 can hold it.
 */
export function collectionDocumentShapesOf(
  models: Readonly<Record<string, DocumentModel & StoredModel>>,
  unmapped: UnmappedDocumentFields = {},
): Readonly<Record<string, readonly MongoDocumentShape[]>> {
  return Object.fromEntries(
    Object.entries(collectionRootModelsOf(models)).map(([collection, modelNames]) => [
      collection,
      blindCast<
        readonly MongoDocumentShape[],
        'the normal form only leaves out optional keys and repeated entries'
      >(
        normalMongoDocumentShapes(
          modelNames.map((name) =>
            withoutRestatedFields(
              withoutModelInsideItself(declaredDocumentShapeOf(models, name, unmapped)),
            ),
          ),
        ),
      ),
    ]),
  );
}
