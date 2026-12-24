import {
  type ContractField,
  type ContractModel,
  type ContractValueObject,
  type JsonValue,
  valueObjectAt,
} from '@internal/contract/types';
import {
  collectionRootModelsOf,
  defaultMongoDomainNamespaceId,
  type MongoContract,
  type MongoModelStorage,
  type MongoNamespaceEntries,
  missingListMeansEmpty,
  mongoModelsOf,
  ownStoredNamesOf,
} from '@internal/mongo-contract';
import type { MongoFieldShape, MongoResultShape } from '@internal/mongo-query-ast/execution';
import { freezeMongoFieldShape, freezeMongoResultShape } from '@internal/mongo-query-ast/execution';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';

const UNKNOWN: MongoFieldShape = Object.freeze({ kind: 'unknown' as const });

/** The contract a shape is read from, and the collection that stores the documents it describes. */
export interface MongoShapeSource {
  readonly contract: Pick<MongoContract, 'domain' | 'storage' | 'defaultControlPolicy'>;
  readonly collection: string;
}

interface FieldShapeContext {
  readonly contract: MongoShapeSource['contract'] | undefined;
  readonly missingListMeansEmpty: boolean;
}

function contextOf(source: MongoShapeSource | undefined): FieldShapeContext {
  return {
    contract: source?.contract,
    missingListMeansEmpty:
      source !== undefined && missingListMeansEmpty(source.contract, source.collection),
  };
}

function ownEntry<T>(
  entries: Readonly<Record<string, T>> | undefined,
  name: string,
): T | undefined {
  return entries !== undefined && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

/** The members of the enum that types `field`: a model's field names the enum, a value object's field its storage value set. */
function enumMembersOf(
  field: ContractField,
  contract: MongoShapeSource['contract'] | undefined,
): readonly JsonValue[] | undefined {
  const reference = field.valueSet;
  if (reference === undefined || reference.spaceId !== undefined || contract === undefined) {
    return undefined;
  }
  const { namespaceId, entityName } = reference;
  if (reference.entityKind === 'enum') {
    return ownEntry(contract.domain.namespaces[namespaceId]?.enum, entityName)?.members.map(
      (member) => member.value,
    );
  }
  const entries = contract.storage.namespaces[namespaceId]?.entries;
  return ownEntry(
    entries === undefined
      ? undefined
      : blindCast<
          MongoNamespaceEntries,
          'a validated MongoDB contract holds MongoDB value sets under valueSet'
        >(entries).valueSet,
    entityName,
  )?.values;
}

function valueObjectFields(
  valueObject: ContractValueObject,
  context: FieldShapeContext,
  enclosing: ReadonlySet<ContractValueObject>,
): Record<string, MongoFieldShape> {
  return Object.fromEntries(
    Object.entries(valueObject.fields).map(([name, field]) => [
      name,
      fieldShape(field, context, enclosing),
    ]),
  );
}

function elementShape(
  field: ContractField,
  context: FieldShapeContext,
  enclosing: ReadonlySet<ContractValueObject>,
): MongoFieldShape {
  const { type } = field;
  const nullable = !!field.many && field.many.elementNullable;
  if (type.kind === 'scalar') {
    return {
      kind: 'leaf',
      codecId: type.codecId,
      nullable,
      ...ifDefined('members', enumMembersOf(field, context.contract)),
    };
  }
  if (type.kind !== 'valueObject' || context.contract === undefined) return UNKNOWN;
  const valueObject = valueObjectAt(context.contract.storage, type);
  if (valueObject === undefined || enclosing.has(valueObject)) return UNKNOWN;
  return {
    kind: 'document',
    nullable,
    fields: valueObjectFields(valueObject, context, new Set([...enclosing, valueObject])),
  };
}

function fieldShape(
  field: ContractField,
  context: FieldShapeContext,
  enclosing: ReadonlySet<ContractValueObject>,
): MongoFieldShape {
  if (field.dict === true) return UNKNOWN;
  const element = elementShape(field, context, enclosing);
  if (element.kind === 'unknown') return UNKNOWN;
  if (field.many) {
    return {
      kind: 'array',
      nullable: field.nullable,
      element,
      ...(context.missingListMeansEmpty && !field.nullable
        ? { whenMissing: { kind: 'empty-list' as const } }
        : {}),
    };
  }
  return { ...element, nullable: field.nullable };
}

function withoutEnum(field: ContractField): ContractField {
  const { valueSet: _valueSet, ...rest } = field;
  return rest;
}

/**
 * The shape the runtime decodes one field against. A value-object field becomes a document of its own fields when the contract of `source` holds the value object its reference names; a value object nested inside itself is left undecoded. Without `source`, an enum's members are not checked and a missing list is not filled.
 */
export function contractFieldToMongoFieldShape(
  field: ContractField,
  source?: MongoShapeSource,
): MongoFieldShape {
  return freezeMongoFieldShape(fieldShape(field, contextOf(source), new Set()));
}

/**
 * The shape the runtime decodes a model's documents against, keyed by stored name. `selection` names stored names; `includes` is keyed by include alias. A field typed by an enum carries the enum's members, except a discriminator, whose value names a kind of document.
 */
export function contractModelToMongoResultShape(
  model: ContractModel<MongoModelStorage>,
  options?: {
    readonly selection?: readonly string[];
    /** The shape of each included relation, keyed by the include's alias: the key its documents have in the returned document. */
    readonly includes?: Readonly<Record<string, MongoFieldShape>>;
    readonly source?: MongoShapeSource;
    /** The other root models the collection stores. */
    readonly otherModels?: readonly string[];
  },
): MongoResultShape {
  const context = contextOf(options?.source);
  const fields: Record<string, MongoFieldShape> = { ...options?.includes };
  const fieldsByStoredName = new Map(
    Object.entries(ownStoredNamesOf(model)).map(([field, storedName]) => [storedName, field]),
  );
  // An explicit empty selection is honored as-is (returns a document shape
  // with no fields). Only the absence of a selection falls back to the model's
  // full field set.
  const keys =
    options?.selection !== undefined ? options.selection : [...fieldsByStoredName.keys()];

  for (const key of keys) {
    if (Object.hasOwn(fields, key)) {
      continue;
    }
    const fieldName = fieldsByStoredName.get(key);
    const cf = fieldName === undefined ? undefined : model.fields[fieldName];
    if (!cf) {
      fields[key] = UNKNOWN;
      continue;
    }
    fields[key] = fieldShape(
      fieldName === model.discriminator?.field ? withoutEnum(cf) : cf,
      context,
      new Set(),
    );
  }
  const otherModels = options?.otherModels ?? [];
  return freezeMongoResultShape({
    kind: 'document',
    fields,
    ...(otherModels.length > 0 ? { otherModels } : {}),
  });
}

const rootModelsByCollection = new WeakMap<
  MongoContract['domain'],
  Readonly<Record<string, readonly string[]>>
>();

/** The root models that share a collection with root model `modelName`. No discriminator tells their documents apart, so each of them is read from every document of the collection. ADR 324. */
export function rootModelsStoredWith(
  contract: Pick<MongoContract, 'domain'>,
  modelName: string,
): readonly string[] {
  const { domain } = contract;
  let roots = rootModelsByCollection.get(domain);
  if (roots === undefined) {
    roots = collectionRootModelsOf({ ...mongoModelsOf(domain, defaultMongoDomainNamespaceId) });
    rootModelsByCollection.set(domain, roots);
  }
  const together = Object.values(roots).find((names) => names.includes(modelName)) ?? [];
  return together.filter((name) => name !== modelName);
}

/** The shape the runtime decodes a whole document of the contract's model `modelName` against, or `unknown` when the contract has no such model. */
export function modelDocumentResultShape(
  contract: MongoContract,
  modelName: string,
  collection: string,
): MongoResultShape {
  const model = mongoModelsOf(contract.domain, defaultMongoDomainNamespaceId)[modelName];
  return model
    ? contractModelToMongoResultShape(model, {
        source: { contract, collection },
        otherModels: rootModelsStoredWith(contract, modelName),
      })
    : freezeMongoResultShape({ kind: 'unknown' });
}
