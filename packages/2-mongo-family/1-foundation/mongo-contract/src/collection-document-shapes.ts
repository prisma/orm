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
import { normalMongoDocumentShapes } from './normal-form';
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

/** A field of a stored document: like a value object's field in storage, or an embedded model. */
export type MongoDocumentField = Omit<ContractValueObjectField, 'type'> & {
  readonly type: MongoStoredFieldType | MongoDocumentType;
};

type DocumentModel = StoredModel &
  Pick<
    ContractModel<MongoModelStorage>,
    'fields' | 'relations' | 'discriminator' | 'variants' | 'storage'
  >;

type DocumentModels = Readonly<Record<string, DocumentModel>>;

function modelIn(models: DocumentModels, name: string): DocumentModel {
  const model = Object.hasOwn(models, name) ? models[name] : undefined;
  assertDefined(model, `Model "${name}" is missing`);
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
): MongoDocumentField {
  return {
    type: storedTypeOf(type, dataTypeOf),
    nullable,
    ...ifDefined('many', many),
    ...ifDefined('dict', dict),
    ...ifDefined('valueSet', valueSet === undefined ? undefined : storageValueSetOf(valueSet)),
  };
}

/** The own fields and embedded models of `modelName`. `containers` are the models it is embedded in, outermost first. */
function storedFieldsOf(
  modelName: string,
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
  containers: readonly string[] = [],
): MongoDocumentFields {
  if (containers.includes(modelName)) {
    throw new InvariantError(
      `Model "${modelName}" is embedded inside itself, so its documents have no end`,
    );
  }
  const model = modelIn(models, modelName);
  const storedNames = ownStoredNamesOf(model);
  const embedStoredNames = ownEmbedStoredNamesOf(model);
  const fields = Object.entries(model.fields).map(
    ([name, field]) => [storedNames[name] ?? name, storedFieldOf(field, dataTypeOf)] as const,
  );
  const embedded = Object.entries(model.relations).flatMap(([name, relation]) => {
    if (!isEmbedRelation(relation)) return [];
    const embeddedFields = storedFieldsOf(relation.to.model, models, dataTypeOf, [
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

/** `fields` with the `_id` every document has: the one MongoDB adds when `model` declares none, and never absent when an embedded model is stored there. */
function withDocumentId(
  model: DocumentModel,
  fields: MongoDocumentFields,
  dataTypeOf: DataTypeOfCodec,
): MongoDocumentFields {
  if (Object.values(ownStoredNamesOf(model)).includes(DOCUMENT_ID)) return fields;
  const added: ContractField = {
    type: { kind: 'scalar', codecId: MONGO_OBJECTID_CODEC_ID },
    nullable: false,
  };
  const { [DOCUMENT_ID]: id = storedFieldOf(added, dataTypeOf), ...others } = fields;
  return { [DOCUMENT_ID]: { ...id, nullable: false }, ...others };
}

/** Stored fields that no field of a model maps, by model name and stored name. */
export type UnmappedStoredFields = Readonly<
  Record<string, Readonly<Record<string, ContractField>>>
>;

/** The documents of root model `modelName`. A variant leaves out the fields of its base that it restates, which the contract builder lets it do only exactly. */
function documentShapeOf(
  modelName: string,
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
  unmappedFields: UnmappedStoredFields,
): MongoDocumentShape {
  const model = modelIn(models, modelName);
  const unmapped = Object.hasOwn(unmappedFields, modelName) ? unmappedFields[modelName] : {};
  const fields = withDocumentId(
    model,
    {
      ...Object.fromEntries(
        Object.entries(unmapped ?? {}).map(([name, field]) => [
          name,
          storedFieldOf(field, dataTypeOf),
        ]),
      ),
      ...storedFieldsOf(modelName, models, dataTypeOf),
    },
    dataTypeOf,
  );
  if (model.discriminator === undefined || model.variants === undefined) return { fields };
  const baseNames = new Set(Object.values(ownStoredNamesOf(model)));
  const variants = Object.entries(model.variants).map(([value, { model: variantName }]) => {
    const added = Object.entries(storedFieldsOf(variantName, models, dataTypeOf)).filter(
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
 * The shapes of the documents each collection holds, keyed by collection name, as storage records them: one entry per kind of root document, whatever the collection's control policy. Two root models stored alike give one entry, and the order of models and variants does not matter. A collection that stores no root model is absent. A field in `unmappedFields` is recorded like any other, unless the model maps the same stored name.
 */
export function collectionDocumentShapesOf(
  models: DocumentModels,
  dataTypeOf: DataTypeOfCodec,
  unmappedFields: UnmappedStoredFields = {},
): Readonly<Record<string, readonly MongoDocumentShape[]>> {
  return Object.fromEntries(
    Object.entries(collectionRootModelsOf(models)).map(([collection, modelNames]) => [
      collection,
      blindCast<
        readonly MongoDocumentShape[],
        'the normal form only leaves out optional keys and repeated entries'
      >(
        normalMongoDocumentShapes(
          modelNames.map((name) => documentShapeOf(name, models, dataTypeOf, unmappedFields)),
        ),
      ),
    ]),
  );
}
