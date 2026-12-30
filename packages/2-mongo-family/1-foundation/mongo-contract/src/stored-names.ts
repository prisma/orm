import type { ContractField, ContractModel, ContractValueObject } from '@internal/contract/types';
import { InvariantError } from '@internal/utils/invariant-error';
import type { MongoModelStorage } from './contract-types';
import { modelAndBasesOf } from './mongo-models';

/** The name MongoDB stores a document's id under. */
export const DOCUMENT_ID = '_id';

/** A field the ORM's `upsert` adds to a filter that names `_id`. MongoDB copies it only into a document it inserts, which is how the update tells an insert from a match; the update removes it, so it is never stored. */
export const UPSERT_INSERTING_FIELD = 'prisma_upsert_inserting';

type StoredNamesModel = Pick<ContractModel<MongoModelStorage>, 'fields' | 'storage'>;

/** Whether JavaScript cannot hold `name` as an ordinary key of an object. */
export function isUnusableAsKey(name: string): boolean {
  return name === '__proto__';
}

/** Why a field or embed relation cannot be stored as `storedName`, if it cannot; the subject is the field or relation. */
export function unsupportedStoredNameReason(storedName: string): string | undefined {
  if (isUnusableAsKey(storedName)) {
    return `is stored as "${storedName}", which JavaScript reads as the prototype of an object rather than as a key`;
  }
  return storedName === UPSERT_INSERTING_FIELD
    ? `is stored as "${UPSERT_INSERTING_FIELD}", a name Prisma reserves: upsert uses it to tell an insert from an update`
    : undefined;
}

const UNADDRESSABLE_KEYS: ReadonlyArray<{
  readonly matches: (key: string) => boolean;
  readonly reason: string;
}> = [
  { matches: (key) => key === '', reason: 'it is empty' },
  {
    matches: (key) => key.includes('.'),
    reason: 'MongoDB reads a name containing "." as a path into embedded documents',
  },
  {
    matches: (key) => key.startsWith('$'),
    reason: 'MongoDB reads a name starting with "$" as an operator',
  },
];

/** Why MongoDB cannot address a key of a document, or of an object inside one, by its name, and so neither rewrite nor check it; `undefined` when it can. */
export function unaddressableKeyReason(key: string): string | undefined {
  return UNADDRESSABLE_KEYS.find((rule) => rule.matches(key))?.reason;
}

/** The stored name of each of `model`'s own fields, keyed by field name. */
export function ownStoredNamesOf(model: StoredNamesModel): Readonly<Record<string, string>> {
  const storageFields = model.storage.fields;
  return Object.fromEntries(
    Object.keys(model.fields).map((name) => {
      const entry = Object.hasOwn(storageFields, name) ? storageFields[name] : undefined;
      if (entry === undefined) {
        throw new InvariantError(`Field "${name}" has no entry in its model's storage.fields`);
      }
      return [name, entry.field];
    }),
  );
}

/** The stored name of each field of a value object: its own name, since a value object has no storage block. */
export function valueObjectStoredNamesOf(
  valueObject: Pick<ContractValueObject, 'fields'>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.keys(valueObject.fields).map((name) => [name, name]));
}

/** The stored name of `fieldName`, one of `model`'s own fields. */
export function ownStoredNameOf(model: StoredNamesModel, fieldName: string): string {
  const storedNames = ownStoredNamesOf(model);
  const storedName = Object.hasOwn(storedNames, fieldName) ? storedNames[fieldName] : undefined;
  if (storedName === undefined) {
    throw new InvariantError(`Model has no field "${fieldName}"`);
  }
  return storedName;
}

/** The own field of `model` stored under `storedName`, or undefined when no own field is. */
export function ownFieldStoredAs(model: StoredNamesModel, storedName: string): string | undefined {
  return Object.entries(ownStoredNamesOf(model)).find(([, stored]) => stored === storedName)?.[0];
}

/** Whether one of `model`'s own fields is stored under `storedName`. */
export function hasOwnFieldStoredAs(model: StoredNamesModel, storedName: string): boolean {
  return ownFieldStoredAs(model, storedName) !== undefined;
}

/** The own field of `model` stored as `_id`, with its name, or undefined when none of its own fields is. */
export function ownDocumentIdFieldOf(
  model: StoredNamesModel,
): { readonly name: string; readonly field: ContractField } | undefined {
  const name = ownFieldStoredAs(model, DOCUMENT_ID);
  const field = name === undefined ? undefined : model.fields[name];
  return name === undefined || field === undefined ? undefined : { name, field };
}

/**
 * The stored name of each of `model`'s own embed relations, keyed by relation name: its `storage.relations` entry, or the relation's own name when it has none.
 */
export function ownEmbedStoredNamesOf(
  model: Pick<ContractModel<MongoModelStorage>, 'relations' | 'storage'>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(model.relations)
      .filter(([, relation]) => !('on' in relation) && !('through' in relation))
      .map(([name]) => [name, model.storage.relations?.[name]?.field ?? name]),
  );
}

/** The stored name of each field of model `modelName`, its own and those it inherits from its base models, keyed by field name. */
export function storedNamesOf(
  models: Readonly<
    Record<string, StoredNamesModel & Pick<ContractModel<MongoModelStorage>, 'base'>>
  >,
  modelName: string,
): Readonly<Record<string, string>> {
  const chain = [...modelAndBasesOf(models, modelName)].reverse();
  return Object.assign({}, ...chain.map((model) => ownStoredNamesOf(model)));
}
