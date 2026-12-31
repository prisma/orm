import {
  type ContractField,
  type ContractModel,
  type ContractValueObject,
  type JsonValue,
  valueObjectAt,
} from '@internal/contract/types';
import {
  defaultMongoDomainNamespaceId,
  type MongoContract,
  type MongoModelStorage,
  type MongoNamespaceEntries,
  mongoModelsOf,
  ownStoredNamesOf,
} from '@internal/mongo-contract';
import type { MongoFieldShape, MongoResultShape } from '@internal/mongo-query-ast/execution';
import { freezeMongoFieldShape, freezeMongoResultShape } from '@internal/mongo-query-ast/execution';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { missingListMeansEmpty } from './missing-list-means-empty';

const UNKNOWN: MongoFieldShape = Object.freeze({ kind: 'unknown' as const });

interface FieldShapeContext {
  readonly storage: MongoContract['storage'];
  readonly missingListMeansEmpty: boolean;
}

function contextOf(
  contract: Pick<MongoContract, 'storage' | 'defaultControlPolicy'>,
  collection: string,
): FieldShapeContext {
  return {
    storage: contract.storage,
    missingListMeansEmpty: missingListMeansEmpty(contract, collection),
  };
}

/** The members of the enum that types `field`, from the value set that the contract stores under the enum's name. */
function enumMembersOf(
  { valueSet }: ContractField,
  storage: MongoContract['storage'],
): readonly JsonValue[] | undefined {
  if (valueSet === undefined || valueSet.spaceId !== undefined) return undefined;
  const entries = storage.namespaces[valueSet.namespaceId]?.entries;
  if (entries === undefined) return undefined;
  const valueSets =
    blindCast<
      MongoNamespaceEntries,
      'a validated MongoDB contract holds MongoDB value sets under valueSet'
    >(entries).valueSet ?? {};
  return Object.hasOwn(valueSets, valueSet.entityName)
    ? valueSets[valueSet.entityName]?.values
    : undefined;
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
      ...ifDefined('members', enumMembersOf(field, context.storage)),
    };
  }
  if (type.kind !== 'valueObject') return UNKNOWN;
  const valueObject = valueObjectAt(context.storage, type);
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

/**
 * The shape the runtime decodes one field against. A value-object field becomes a document of its own fields when the contract holds the value object its reference names; a value object nested inside itself is left undecoded.
 */
export function contractFieldToMongoFieldShape(
  field: ContractField,
  source: {
    readonly contract: Pick<MongoContract, 'storage' | 'defaultControlPolicy'>;
    /** The collection that stores the documents. */
    readonly collection: string;
  },
): MongoFieldShape {
  return freezeMongoFieldShape(
    fieldShape(field, contextOf(source.contract, source.collection), new Set()),
  );
}

/**
 * The shape the runtime decodes a model's documents against, keyed by stored name. `selection` names stored names; `includes` is keyed by include alias. The discriminator is not checked against its enum.
 */
export function contractModelToMongoResultShape(
  model: ContractModel<MongoModelStorage>,
  options: {
    readonly contract: Pick<MongoContract, 'storage' | 'defaultControlPolicy'>;
    /** The collection that stores the documents. */
    readonly collection: string;
    readonly selection?: readonly string[];
    /** The shape of each included relation, keyed by the include's alias: the key its documents have in the returned document. */
    readonly includes?: Readonly<Record<string, MongoFieldShape>>;
  },
): MongoResultShape {
  const context = contextOf(options.contract, options.collection);
  const fields: Record<string, MongoFieldShape> = { ...options.includes };
  const fieldsByStoredName = new Map(
    Object.entries(ownStoredNamesOf(model)).map(([field, storedName]) => [storedName, field]),
  );
  // An explicit empty selection is honored as-is (returns a document shape
  // with no fields). Only the absence of a selection falls back to the model's
  // full field set.
  const keys = options.selection !== undefined ? options.selection : [...fieldsByStoredName.keys()];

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
    const { valueSet: _valueSet, ...withoutEnum } = cf;
    const checked = fieldName === model.discriminator?.field ? withoutEnum : cf;
    fields[key] = fieldShape(checked, context, new Set());
  }
  return freezeMongoResultShape({ kind: 'document', fields });
}

/** The shape the runtime decodes a whole document of the contract's model `modelName` against, or `unknown` when the contract has no such model. */
export function modelDocumentResultShape(
  contract: MongoContract,
  modelName: string,
  collection: string,
): MongoResultShape {
  const model = mongoModelsOf(contract.domain, defaultMongoDomainNamespaceId)[modelName];
  return model
    ? contractModelToMongoResultShape(model, { contract, collection })
    : freezeMongoResultShape({ kind: 'unknown' });
}
