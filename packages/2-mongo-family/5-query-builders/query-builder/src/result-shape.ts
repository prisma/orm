import {
  type ContractField,
  type ContractModel,
  type ContractValueObject,
  type StorageBase,
  valueObjectAt,
} from '@internal/contract/types';
import {
  defaultMongoDomainNamespaceId,
  type MongoContract,
  type MongoModelStorage,
  mongoModelsOf,
  ownStoredNamesOf,
} from '@internal/mongo-contract';
import type { MongoFieldShape, MongoResultShape } from '@internal/mongo-query-ast/execution';
import { freezeMongoFieldShape, freezeMongoResultShape } from '@internal/mongo-query-ast/execution';
import { ifDefined } from '@internal/utils/defined';

const UNKNOWN: MongoFieldShape = Object.freeze({ kind: 'unknown' as const });

const NO_STORAGE: Pick<StorageBase, 'namespaces'> = { namespaces: {} };

function valueObjectFields(
  valueObject: ContractValueObject,
  storage: Pick<StorageBase, 'namespaces'>,
  enclosing: ReadonlySet<ContractValueObject>,
): Record<string, MongoFieldShape> {
  return Object.fromEntries(
    Object.entries(valueObject.fields).map(([name, field]) => [
      name,
      fieldShape(field, storage, enclosing),
    ]),
  );
}

function elementShape(
  field: ContractField,
  storage: Pick<StorageBase, 'namespaces'>,
  enclosing: ReadonlySet<ContractValueObject>,
): MongoFieldShape {
  const { type } = field;
  const nullable = !!field.many && field.many.elementNullable;
  if (type.kind === 'scalar') {
    return { kind: 'leaf', codecId: type.codecId, nullable };
  }
  if (type.kind !== 'valueObject') return UNKNOWN;
  const valueObject = valueObjectAt(storage, type);
  if (valueObject === undefined || enclosing.has(valueObject)) return UNKNOWN;
  return {
    kind: 'document',
    nullable,
    fields: valueObjectFields(valueObject, storage, new Set([...enclosing, valueObject])),
  };
}

function fieldShape(
  field: ContractField,
  storage: Pick<StorageBase, 'namespaces'>,
  enclosing: ReadonlySet<ContractValueObject>,
): MongoFieldShape {
  if (field.dict === true) return UNKNOWN;
  const element = elementShape(field, storage, enclosing);
  if (element.kind === 'unknown') return UNKNOWN;
  if (field.many) {
    return { kind: 'array', nullable: field.nullable, element };
  }
  return { ...element, nullable: field.nullable };
}

/**
 * The shape the runtime decodes one field against. A value-object field becomes a document of its own fields when `storage` holds the value object its reference names; a value object nested inside itself is left undecoded.
 */
export function contractFieldToMongoFieldShape(
  field: ContractField,
  storage: Pick<StorageBase, 'namespaces'> = NO_STORAGE,
): MongoFieldShape {
  return freezeMongoFieldShape(fieldShape(field, storage, new Set()));
}

/**
 * The shape of each variant of a polymorphic model, keyed by discriminator value, with the base fields and that variant's own fields. `undefined` for a model without variants or when the contract cannot resolve them.
 */
function variantShapeFields(
  model: ContractModel<MongoModelStorage>,
  baseFields: Readonly<Record<string, MongoFieldShape>>,
  selection: readonly string[] | undefined,
  storage: Pick<StorageBase, 'namespaces'> | undefined,
  contract: MongoContract | undefined,
):
  | {
      readonly discriminatorField: string;
      readonly byValue: Readonly<Record<string, Readonly<Record<string, MongoFieldShape>>>>;
    }
  | undefined {
  const discriminator = model.discriminator;
  const refs = model.variants;
  if (discriminator === undefined || refs === undefined || contract === undefined) return undefined;
  const discriminatorField = ownStoredNamesOf(model)[discriminator.field];
  if (discriminatorField === undefined) return undefined;
  const models = mongoModelsOf(contract.domain, defaultMongoDomainNamespaceId);
  const byValue: Record<string, Readonly<Record<string, MongoFieldShape>>> = {};
  for (const [value, ref] of Object.entries(refs)) {
    const variantModel = models[ref.model];
    if (variantModel === undefined) continue;
    const variantStoredNames = ownStoredNamesOf(variantModel);
    const variantFieldsByStoredName = new Map(
      Object.entries(variantStoredNames).map(([fieldName, storedName]) => [storedName, fieldName]),
    );
    const fields: Record<string, MongoFieldShape> = { ...baseFields };
    const keys = selection ?? [...variantFieldsByStoredName.keys()];
    for (const key of keys) {
      const fieldName = variantFieldsByStoredName.get(key);
      const field = fieldName === undefined ? undefined : variantModel.fields[fieldName];
      if (field === undefined) continue;
      fields[key] = contractFieldToMongoFieldShape(field, storage);
    }
    Object.defineProperty(byValue, value, {
      value: fields,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  if (Object.keys(byValue).length === 0) return undefined;
  return { discriminatorField, byValue };
}

/**
 * The shape the runtime decodes a model's documents against, keyed by stored name. `selection` names stored names; `includes` is keyed by include alias. With `contract`, a polymorphic model carries one shape per variant, selected by the discriminator value.
 */
export function contractModelToMongoResultShape(
  model: ContractModel<MongoModelStorage>,
  options?: {
    readonly selection?: readonly string[];
    /** The shape of each included relation, keyed by the include's alias: the key its documents have in the returned document. */
    readonly includes?: Readonly<Record<string, MongoFieldShape>>;
    readonly storage?: Pick<StorageBase, 'namespaces'>;
    /** The contract, so a polymorphic model's variant fields become one shape per discriminator value. */
    readonly contract?: MongoContract;
  },
): MongoResultShape {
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
    fields[key] = contractFieldToMongoFieldShape(cf, options?.storage);
  }
  const variants = variantShapeFields(
    model,
    fields,
    options?.selection,
    options?.storage,
    options?.contract,
  );
  return freezeMongoResultShape({ kind: 'document', fields, ...ifDefined('variants', variants) });
}

/** The shape the runtime decodes a whole document of the contract's model `modelName` against, or `unknown` when the contract has no such model. */
export function modelDocumentResultShape(
  contract: MongoContract,
  modelName: string,
): MongoResultShape {
  const model = mongoModelsOf(contract.domain, defaultMongoDomainNamespaceId)[modelName];
  return model
    ? contractModelToMongoResultShape(model, { storage: contract.storage, contract })
    : freezeMongoResultShape({ kind: 'unknown' });
}
