import type {
  ContractField,
  ContractFieldType,
  ContractModel,
  ContractValueObjectField,
} from '@internal/contract/types';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { collectionRootModelsOf, type StoredModel } from './collection-root-models';
import type { MongoModelStorage } from './contract-types';
import { isSameStoredField, normalMongoDocuments } from './normal-form';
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

/** The `_id` MongoDB adds to a document inserted without one. */
const ADDED_DOCUMENT_ID: MongoDocumentField = {
  type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
  nullable: false,
};

function modelIn(models: DocumentModels, name: string): DocumentModel | undefined {
  return Object.hasOwn(models, name) ? models[name] : undefined;
}

function storedField({ valueSet, ...field }: ContractField): MongoDocumentField {
  return valueSet === undefined
    ? field
    : { ...field, valueSet: { ...valueSet, plane: 'storage', entityKind: 'valueSet' } };
}

function storedNameIn(storedNames: Readonly<Record<string, string>>, name: string): string {
  const storedName = storedNames[name];
  assertDefined(storedName, `"${name}" has a stored name`);
  return storedName;
}

/** The own fields and embedded models of `modelName`, leaving out those `base` already has. `containers` are the models it is embedded in, outermost first. */
function storedFieldsOf(
  modelName: string,
  model: DocumentModel,
  models: DocumentModels,
  {
    base,
    containers = [],
  }: { readonly base?: DocumentModel; readonly containers?: readonly string[] } = {},
): MongoDocumentFields {
  if (containers.includes(modelName)) {
    throw new InvariantError(
      `Model "${modelName}" is embedded inside itself, so its documents have no end`,
    );
  }
  const storedNames = ownStoredNamesOf(model);
  const embedStoredNames = ownEmbedStoredNamesOf(model);
  const fields = Object.entries(model.fields)
    .filter(([name]) => base === undefined || !Object.hasOwn(base.fields, name))
    .map(([name, field]) => [storedNameIn(storedNames, name), storedField(field)] as const);
  const embeds = Object.entries(model.relations).flatMap(([name, relation]) => {
    if (!isEmbedRelation(relation)) return [];
    if (base !== undefined && Object.hasOwn(base.relations, name)) return [];
    const embeddedName = relation.to.model;
    const embedded = modelIn(models, embeddedName);
    assertDefined(embedded, `Embedded model "${embeddedName}" is missing`);
    const field: MongoDocumentField = {
      nullable: true,
      type: {
        kind: 'document',
        fields: storedFieldsOf(embeddedName, embedded, models, {
          containers: [...containers, modelName],
        }),
      },
      ...(relation.cardinality === '1:N' ? { many: { elementNullable: false } } : {}),
    };
    return [[storedNameIn(embedStoredNames, name), field] as const];
  });
  return Object.fromEntries([...fields, ...embeds]);
}

/** `fields` with the `_id` every document has: the one MongoDB adds when `model` declares none, and never absent when an embedded model is stored there. */
function withDocumentId(model: DocumentModel, fields: MongoDocumentFields): MongoDocumentFields {
  if (Object.values(ownStoredNamesOf(model)).includes(DOCUMENT_ID)) return fields;
  const id = { ...(fields[DOCUMENT_ID] ?? ADDED_DOCUMENT_ID), nullable: false };
  return { [DOCUMENT_ID]: id, ...fields, ...(DOCUMENT_ID in fields ? { [DOCUMENT_ID]: id } : {}) };
}

/** The documents of root model `modelName` as its models declare them, in their order. A variant leaves out only the fields its base has by the same field name. */
export function declaredDocumentOf(models: DocumentModels, modelName: string): MongoDocumentShape {
  const model = modelIn(models, modelName);
  assertDefined(model, `Root model "${modelName}" is missing`);
  const fields = withDocumentId(model, storedFieldsOf(modelName, model, models));
  if (model.discriminator === undefined || model.variants === undefined) return { fields };
  const variants = Object.entries(model.variants).map(([value, { model: variantName }]) => {
    const variant = modelIn(models, variantName);
    assertDefined(variant, `Variant model "${variantName}" of "${modelName}" is missing`);
    return [
      value,
      { fields: storedFieldsOf(variantName, variant, models, { base: model }) },
    ] as const;
  });
  return {
    fields,
    discriminator: ownStoredNameOf(model, model.discriminator.field),
    variants: Object.fromEntries(variants),
  };
}

/** `document` without the variant fields that only restate a stored field of the base, such as an `_id` the base leaves to MongoDB. */
function withoutRestatedFields(document: MongoDocumentShape): MongoDocumentShape {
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
 * The documents each collection holds, keyed by collection name, in the form storage records: one entry per kind of root document, whatever the collection's control policy. Two root models stored alike give one entry, and the order of models and variants does not matter. A collection that stores no root model is absent.
 *
 * Throws an `InvariantError` for a model embedded inside itself. The contract builder refuses one, so only a contract stored by 8.0.1 can hold it.
 */
export function collectionDocumentsOf(
  models: Readonly<Record<string, DocumentModel & StoredModel>>,
): Readonly<Record<string, readonly MongoDocumentShape[]>> {
  return Object.fromEntries(
    Object.entries(collectionRootModelsOf(models)).map(([collection, modelNames]) => [
      collection,
      blindCast<
        readonly MongoDocumentShape[],
        'the normal form only leaves out optional keys and repeated entries'
      >(
        normalMongoDocuments(
          modelNames.map((name) => withoutRestatedFields(declaredDocumentOf(models, name))),
        ),
      ),
    ]),
  );
}

/** Whether the documents of root model `modelName`, its variants included, hold a model embedded inside itself. */
export function holdsModelInsideItself(models: DocumentModels, modelName: string): boolean {
  const recurs = (name: string, containers: readonly string[]): boolean =>
    containers.includes(name) ||
    Object.values(modelIn(models, name)?.relations ?? {}).some(
      (relation) => isEmbedRelation(relation) && recurs(relation.to.model, [...containers, name]),
    );
  const variants = Object.values(modelIn(models, modelName)?.variants ?? {});
  return [modelName, ...variants.map((variant) => variant.model)].some((name) => recurs(name, []));
}
