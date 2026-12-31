import type {
  ContractField,
  ContractModel,
  ContractValueObjectField,
  ValueSetRef,
} from '@internal/contract/types';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { collectionRootModelsOf, type StoredModel } from './collection-root-models';
import type { MongoModelStorage } from './contract-types';
import { MONGO_OBJECTID_CODEC_ID } from './document-id-refusal';
import { normalizeMongoDocumentShapes } from './normal-form';
import { isEmbedRelation } from './relation-fields';
import {
  DOCUMENT_ID,
  ownEmbedStoredNamesOf,
  ownStoredNameOf,
  ownStoredNamesOf,
} from './stored-names';
import { type DataTypeOfCodec, type MongoStoredFieldType, storedTypeOf } from './stored-types';

/** Fields keyed by the name documents store them under. */
export type MongoDocumentFields = Readonly<Record<string, MongoDocumentField>>;

/** The fields a variant adds to those of its base. */
export type MongoDocumentVariant = { readonly fields: MongoDocumentFields };

/** The documents of one root model, with those of its variants. (`ValidatorDocumentShape` stands for the documents of one variant.) `discriminator` is the stored name of the field that tells its variants apart, and `variants` is keyed by that field's value. */
export type MongoDocumentShape = { readonly fields: MongoDocumentFields } & (
  | {
      readonly discriminator: string;
      readonly variants: Readonly<Record<string, MongoDocumentVariant>>;
    }
  | { readonly discriminator?: never; readonly variants?: never }
);

/** The type of a field that holds an embedded model, written in place. */
export type MongoEmbeddedDocumentType = { readonly kind: 'document' } & MongoDocumentShape;

/** A field of a stored document. It has the settings of a value object's field, but its type can also be an embedded model. */
export type MongoDocumentField = Omit<ContractValueObjectField, 'type'> & {
  readonly type: MongoStoredFieldType | MongoEmbeddedDocumentType;
};

type DocumentModel = StoredModel &
  Pick<
    ContractModel<MongoModelStorage>,
    'fields' | 'relations' | 'discriminator' | 'variants' | 'storage'
  >;

type DocumentModels = Readonly<Record<string, DocumentModel>>;

function modelIn(models: DocumentModels, name: string, container?: string): DocumentModel {
  const model = Object.hasOwn(models, name) ? models[name] : undefined;
  assertDefined(
    model,
    container === undefined
      ? `The contract has no model "${name}"`
      : `Model "${container}" embeds model "${name}", which the contract does not have`,
  );
  return model;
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
function storedFieldOf(
  { type, nullable, many, dict, valueSet }: ContractField,
  dataTypeOf: DataTypeOfCodec,
  place: { readonly modelName: string; readonly fieldName: string },
): MongoDocumentField {
  if (type.kind === 'union') {
    throw new InvariantError(
      `Model "${place.modelName}" field "${place.fieldName}" has a union type, which documentShapes cannot record`,
    );
  }
  return {
    type: storedTypeOf(type, dataTypeOf),
    nullable,
    ...ifDefined('many', many),
    ...ifDefined('dict', dict),
    ...ifDefined('valueSet', valueSet === undefined ? undefined : storageValueSetOf(valueSet)),
  };
}

/** The own fields and embedded models of `modelName`. `containers` are the models it is embedded in, outermost first. */
function ownDocumentFieldsOf(
  modelName: string,
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
  containers: readonly string[] = [],
): MongoDocumentFields {
  if (containers.includes(modelName)) {
    const path = [...containers.slice(containers.indexOf(modelName)), modelName].join(' → ');
    throw new InvariantError(
      `Model "${modelName}" embeds itself (${path}), which a contract cannot describe`,
    );
  }
  const model = modelIn(models, modelName, containers.at(-1));
  const storedNames = ownStoredNamesOf(model);
  const embedStoredNames = ownEmbedStoredNamesOf(model);
  const fields = Object.entries(model.fields).map(
    ([name, field]) =>
      [
        storedNames[name] ?? name,
        storedFieldOf(field, dataTypeOf, { modelName, fieldName: name }),
      ] as const,
  );
  const embedded = Object.entries(model.relations).flatMap(([name, relation]) => {
    if (!isEmbedRelation(relation)) return [];
    const embeddedFields = ownDocumentFieldsOf(relation.to.model, models, dataTypeOf, [
      ...containers,
      modelName,
    ]);
    const field: MongoDocumentField = {
      nullable: true,
      type: { kind: 'document', fields: embeddedFields },
      ...(relation.cardinality === '1:N' ? { many: { elementNullable: false } } : {}),
    };
    return [[embedStoredNames[name] ?? name, field] as const];
  });
  return Object.fromEntries([...fields, ...embedded]);
}

/** Makes sure that `fields` has an `_id`. If the model stores nothing as `_id`, this adds the ObjectId that MongoDB generates. If it stores an embedded model as `_id`, that field becomes non-nullable, because every document has an `_id`. */
function withDocumentId(
  modelName: string,
  model: DocumentModel,
  fields: MongoDocumentFields,
  dataTypeOf: DataTypeOfCodec,
): MongoDocumentFields {
  if (Object.values(ownStoredNamesOf(model)).includes(DOCUMENT_ID)) return fields;
  const added: ContractField = {
    type: { kind: 'scalar', codecId: MONGO_OBJECTID_CODEC_ID },
    nullable: false,
  };
  const place = { modelName, fieldName: DOCUMENT_ID };
  const { [DOCUMENT_ID]: id = storedFieldOf(added, dataTypeOf, place), ...others } = fields;
  return { [DOCUMENT_ID]: { ...id, nullable: false }, ...others };
}

/** Stored fields that no field of a model maps, by model name and stored name. */
export type UnmappedStoredFields = Readonly<
  Record<string, Readonly<Record<string, ContractField>>>
>;

/** The documents of root model `modelName`. A variant's entry leaves out the fields that it repeats from its base. Nothing is lost, because the contract builder refuses a repeated field that differs from the base's. */
function documentShapeOf(
  modelName: string,
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
  unmappedFields: UnmappedStoredFields,
): MongoDocumentShape {
  const model = modelIn(models, modelName);
  const unmapped = Object.hasOwn(unmappedFields, modelName) ? unmappedFields[modelName] : {};
  const fields = withDocumentId(
    modelName,
    model,
    {
      ...Object.fromEntries(
        Object.entries(unmapped ?? {}).map(([name, field]) => [
          name,
          storedFieldOf(field, dataTypeOf, { modelName, fieldName: name }),
        ]),
      ),
      ...ownDocumentFieldsOf(modelName, models, dataTypeOf),
    },
    dataTypeOf,
  );
  if (model.discriminator === undefined || model.variants === undefined) return { fields };
  const baseNames = new Set(Object.values(ownStoredNamesOf(model)));
  const variants = Object.entries(model.variants).map(([value, { model: variantName }]) => {
    const added = Object.entries(ownDocumentFieldsOf(variantName, models, dataTypeOf)).filter(
      ([storedName]) => !baseNames.has(storedName),
    );
    return [value, { fields: Object.fromEntries(added) }] as const;
  });
  return {
    fields,
    discriminator: ownStoredNameOf(model, model.discriminator.field),
    variants: Object.fromEntries(variants),
  };
}

/**
 * The shapes of the documents each collection holds, like `collectionDocumentShapesOf`, with the stored fields in `unmappedFields`, unless the model maps the same stored name. It does not check whether a model may have them: the contract builder does.
 */
export function documentShapesWithUnmappedFieldsOf(
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
  unmappedFields: UnmappedStoredFields,
): Readonly<Record<string, readonly MongoDocumentShape[]>> {
  return Object.fromEntries(
    Object.entries(collectionRootModelsOf(models)).map(([collection, modelNames]) => [
      collection,
      blindCast<readonly MongoDocumentShape[], 'the normal form only leaves out optional keys'>(
        normalizeMongoDocumentShapes(
          modelNames.map((name) => documentShapeOf(name, models, dataTypeOf, unmappedFields)),
        ),
      ),
    ]),
  );
}

/**
 * The shapes of the documents each collection holds, keyed by collection name, as storage records them: one entry for each root model, in the order of the models' names, also when two are equal, whatever the collection's control policy. The order is part of the contract, because no name is written: it shows a change of one model that another model hides (ADR 360). A collection that stores no root model is absent.
 */
export function collectionDocumentShapesOf(
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
): Readonly<Record<string, readonly MongoDocumentShape[]>> {
  return documentShapesWithUnmappedFieldsOf(models, dataTypeOf, {});
}
