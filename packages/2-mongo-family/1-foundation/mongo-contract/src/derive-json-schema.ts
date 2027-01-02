import { compareCodeUnits } from '@internal/contract/hashing-utils';
import type {
  ContractEmbedRelation,
  ContractField,
  ContractModel,
  ContractRelation,
  ContractValueObject,
  JsonValue,
  StorageBase,
} from '@internal/contract/types';
import { valueObjectAt } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import { assertDefined } from '@internal/utils/assertions';
import { ifDefined } from '@internal/utils/defined';
import type { MongoModelStorage } from './contract-types';
import { MongoValidator } from './ir/mongo-validator';
import {
  acceptedValuesOfCodec,
  bsonTypesOfCodec,
  type MongoAcceptedValues,
  textFormOfCodec,
} from './mongo-data-type';
import { modelKey, recursiveGroupsOf, valueObjectKey } from './recursive-groups';
import { isEmbedRelation } from './relation-fields';
import {
  DOCUMENT_ID,
  ownEmbedStoredNamesOf,
  ownStoredNameOf,
  ownStoredNamesOf,
  valueObjectStoredNamesOf,
} from './stored-names';

/**
 * The permitted values a field's value set restricts it to, keyed by the value set's name — the
 * storage `entries.valueSet` slot. The validator's `enum` keyword is sourced from these, not from
 * `domain.enum`.
 */
export type FieldValueSets = Record<string, { readonly values: readonly JsonValue[] }>;

export type ValidatorModel = Pick<
  ContractModel<MongoModelStorage>,
  'fields' | 'relations' | 'discriminator' | 'variants' | 'storage'
>;

interface SchemaSources extends ModelValidatorSources {
  /** The recursive group of each value object and embedded model in one, from {@link recursiveGroupsOf}. */
  readonly groups: ReadonlyMap<string, number>;
  /** The recursive groups entered on the path from the root to the schema being written. */
  readonly enteredGroups: ReadonlySet<number>;
}

/**
 * `$jsonSchema` has no references, so a type that contains itself, directly or through other types, cannot be described at every depth. The validator describes the type through which a path enters a recursive group in full, and accepts any object for each field below it that refers back into that group. So each group is written out once for each place a document enters it, and no valid document is refused.
 */
const OPEN_OBJECT: Record<string, unknown> = { bsonType: 'object' };

function sourcesFor(input: ModelValidatorSources, rootKey: string): SchemaSources {
  const groups = recursiveGroupsOf(input.storage, input.models);
  const rootGroup = groups.get(rootKey);
  return {
    ...input,
    groups,
    enteredGroups: new Set(rootGroup === undefined ? [] : [rootGroup]),
  };
}

function objectSchemaOf(
  key: string,
  shape: StoredShape,
  sources: SchemaSources,
): Record<string, unknown> {
  const group = sources.groups.get(key);
  if (group !== undefined && sources.enteredGroups.has(group)) return OPEN_OBJECT;
  return deriveObjectSchema(shape, entering(key, sources));
}

/** `sources` with the recursive group of the type `key` entered, if it has one. */
function entering(key: string, sources: SchemaSources): SchemaSources {
  const group = sources.groups.get(key);
  if (group === undefined || sources.enteredGroups.has(group)) return sources;
  return { ...sources, enteredGroups: new Set([...sources.enteredGroups, group]) };
}

interface StoredShape {
  readonly fields: Record<string, ContractField>;
  readonly relations: Record<string, ContractRelation>;
  /** The stored name of each field, keyed by field name. */
  readonly storedNames: Readonly<Record<string, string>>;
  /** The stored name of each embed relation, keyed by relation name. */
  readonly embedStoredNames: Readonly<Record<string, string>>;
}

function modelShape(model: ValidatorModel): StoredShape {
  return {
    fields: model.fields,
    relations: model.relations,
    storedNames: ownStoredNamesOf(model),
    embedStoredNames: ownEmbedStoredNamesOf(model),
  };
}

function valueObjectShape(valueObject: ContractValueObject): StoredShape {
  return {
    fields: valueObject.fields,
    relations: {},
    storedNames: valueObjectStoredNamesOf(valueObject),
    embedStoredNames: {},
  };
}

const NOTHING_INHERITED: StoredShape = {
  fields: {},
  relations: {},
  storedNames: {},
  embedStoredNames: {},
};

/**
 * The `bsonType` keyword for a list of BSON type names: the name itself for one entry, the list for several.
 */
function bsonTypeKeyword(bsonTypes: readonly string[]): string | readonly string[] {
  const [only, ...rest] = bsonTypes;
  return only !== undefined && rest.length === 0 ? only : [...bsonTypes];
}

function withNull(bsonTypes: readonly string[]): readonly string[] {
  return bsonTypes.includes('null') ? bsonTypes : ['null', ...bsonTypes];
}

function conditionsOf({ minimum, maximum, whole }: MongoAcceptedValues): Record<string, unknown> {
  return {
    ...(whole === true ? { multipleOf: 1 } : {}),
    ...(minimum === undefined ? {} : { minimum }),
    ...(maximum === undefined ? {} : { maximum }),
  };
}

/** The schema of one value: only a `bsonType` if the data type accepts nothing but the BSON types that Prisma writes. Otherwise it also has an `anyOf`, whose first branch has to name the types that Prisma writes, because {@link propertyValuesOf} finds them by this position. */
function valueSchema(
  written: readonly string[],
  accepted: readonly MongoAcceptedValues[],
): Record<string, unknown> {
  if (accepted.length === 0) return { bsonType: bsonTypeKeyword(written) };
  const branches = new Map<
    string,
    { readonly types: string[]; readonly values: MongoAcceptedValues }
  >();
  for (const values of accepted) {
    const key = JSON.stringify(conditionsOf(values));
    const branch = branches.get(key) ?? { types: [], values };
    branch.types.push(values.bsonType);
    branches.set(key, branch);
  }
  return {
    bsonType: [...written, ...[...branches.values()].flatMap(({ types }) => types)],
    anyOf: [
      { bsonType: bsonTypeKeyword(written) },
      ...[...branches.values()].map(({ types, values }) => ({
        bsonType: bsonTypeKeyword(types),
        ...conditionsOf(values),
      })),
    ],
  };
}

function anyValueSchema(field: ContractField): Record<string, unknown> {
  if ('many' in field && field.many) {
    return { bsonType: field.nullable ? ['null', 'array'] : 'array', items: {} };
  }
  return {};
}

/** The schema of a place that holds one object of `objectSchema`, or a list of them, and `null` if it may. */
function objectPlaceSchema(
  objectSchema: Record<string, unknown>,
  {
    nullable,
    many,
  }: { readonly nullable: boolean; readonly many?: ContractField['many'] | undefined },
): Record<string, unknown> {
  if (many) {
    return {
      bsonType: nullable ? ['null', 'array'] : 'array',
      items: objectPlaceSchema(objectSchema, { nullable: many.elementNullable }),
    };
  }
  return nullable ? { oneOf: [{ bsonType: 'null' }, objectSchema] } : objectSchema;
}

function fieldToBsonSchema(
  field: ContractField,
  sources: SchemaSources,
): Record<string, unknown> | undefined {
  const { lookups, storage, valueSets } = sources;
  if (field.type.kind === 'scalar') {
    const bsonTypes = bsonTypesOfCodec(field.type.codecId, lookups);
    assertDefined(
      bsonTypes,
      `Field codec "${field.type.codecId}" has no MongoDB data type; the authoring surface refuses such a field before it derives the validator`,
    );
    if (bsonTypes.length === 0) return anyValueSchema(field);
    const accepted = acceptedValuesOfCodec(field.type.codecId, lookups);
    const textForm = textFormOfCodec(field.type.codecId, lookups);
    const enumValues =
      field.valueSet === undefined ? undefined : valueSets[field.valueSet.entityName]?.values;
    const schemaOf = (nullable: boolean): Record<string, unknown> => ({
      ...valueSchema(nullable ? withNull(bsonTypes) : bsonTypes, accepted),
      ...(enumValues === undefined
        ? ifDefined('pattern', textForm?.pattern)
        : { enum: nullable ? [...enumValues, null] : enumValues }),
    });
    return field.many
      ? {
          bsonType: field.nullable ? ['null', 'array'] : 'array',
          items: schemaOf(field.many.elementNullable),
        }
      : schemaOf(field.nullable);
  }

  if (field.type.kind === 'valueObject') {
    const vo = valueObjectAt(storage, field.type);
    if (!vo) return undefined;
    const voSchema = objectSchemaOf(valueObjectKey(field.type), valueObjectShape(vo), sources);
    return objectPlaceSchema(voSchema, field);
  }

  return undefined;
}

/**
 * An embedded model is stored inside its owner's document as a closed object (a list of them for `1:N`). The contract does not say whether one must be present, and the ORM creates documents without them, so the property is never required, and it may be `null`, which means the same. `isDocumentId` says that it is the `_id` of the document, which is always there.
 */
function embedToBsonSchema(
  relation: ContractEmbedRelation,
  sources: SchemaSources,
  { isDocumentId }: { readonly isDocumentId: boolean },
): Record<string, unknown> {
  const embeddedName = relation.to.model;
  const embedded = sources.models[embeddedName];
  assertDefined(embedded, `Embedded model "${embeddedName}" is missing`);
  const schema = objectSchemaOf(modelKey(embeddedName), modelShape(embedded), sources);
  return objectPlaceSchema(schema, {
    nullable: !isDocumentId,
    many: relation.cardinality === '1:N' ? { elementNullable: false } : undefined,
  });
}

/**
 * The properties of `shape`, leaving out the fields and relations `inherited` already describes.
 */
function propertiesOf(
  shape: StoredShape,
  sources: SchemaSources,
  inherited: StoredShape,
  { isDocument }: { readonly isDocument: boolean } = { isDocument: false },
): { properties: Record<string, unknown>; required: string[] } {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [fieldName, field] of Object.entries(shape.fields)) {
    if (Object.hasOwn(inherited.fields, fieldName)) continue;
    const schema = fieldToBsonSchema(field, sources);
    if (schema) {
      const storedName = shape.storedNames[fieldName];
      assertDefined(storedName, `Field "${fieldName}" has a stored name`);
      properties[storedName] = schema;
      if (!field.nullable) {
        required.push(storedName);
      }
    }
  }

  for (const [relationName, relation] of Object.entries(shape.relations)) {
    if (Object.hasOwn(inherited.relations, relationName) || !isEmbedRelation(relation)) continue;
    const storedName = shape.embedStoredNames[relationName];
    assertDefined(storedName, `Embed relation "${relationName}" has a stored name`);
    properties[storedName] = embedToBsonSchema(relation, sources, {
      isDocumentId: isDocument && storedName === DOCUMENT_ID,
    });
  }

  return { properties, required };
}

const OBJECT_ID_SCHEMA = { bsonType: 'objectId' };

function deriveObjectSchema(
  shape: StoredShape,
  sources: SchemaSources,
  { isDocument }: { readonly isDocument: boolean } = { isDocument: false },
): Record<string, unknown> {
  const own = propertiesOf(shape, sources, NOTHING_INHERITED, { isDocument });
  const addsDocumentId = isDocument && !Object.values(shape.storedNames).includes(DOCUMENT_ID);
  const properties = addsDocumentId
    ? { [DOCUMENT_ID]: OBJECT_ID_SCHEMA, ...own.properties }
    : own.properties;
  const required = addsDocumentId ? [DOCUMENT_ID, ...own.required] : own.required;

  const result: Record<string, unknown> = {
    bsonType: 'object',
    properties,
    additionalProperties: false,
  };
  if (required.length > 0) {
    result['required'] = required.sort();
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validatorOf(jsonSchema: Record<string, unknown>): MongoValidator {
  return new MongoValidator({ jsonSchema, validationLevel: 'strict', validationAction: 'error' });
}

interface StoredVariant extends StoredShape {
  readonly discriminatorValue: string;
  /** A variant in a recursive group enters it, as a root model does. */
  readonly modelName: string;
}

function polymorphicSchema(
  base: StoredShape,
  discriminatorField: string,
  variants: readonly StoredVariant[],
  sources: SchemaSources,
): Record<string, unknown> {
  const baseSchema = deriveObjectSchema(base, sources, { isDocument: true });
  const baseProperties = isRecord(baseSchema['properties']) ? baseSchema['properties'] : {};

  const oneOf: Record<string, unknown>[] = [];
  for (const variant of variants) {
    const { properties: variantProperties, required } = propertiesOf(
      variant,
      entering(modelKey(variant.modelName), sources),
      base,
    );

    oneOf.push({
      properties: {
        ...baseProperties,
        [discriminatorField]: { enum: [variant.discriminatorValue] },
        ...variantProperties,
      },
      required: [discriminatorField, ...required].sort(),
      additionalProperties: false,
    });
  }

  const jsonSchema = { ...baseSchema };
  delete jsonSchema['additionalProperties'];
  if (oneOf.length > 0) {
    jsonSchema['oneOf'] = oneOf;
  }
  return jsonSchema;
}

export interface ModelValidatorSources {
  readonly models: Record<string, ValidatorModel>;
  readonly lookups: TypeLookups;
  /** The storage the value objects are read from, at the coordinate each field names. */
  readonly storage: Pick<StorageBase, 'namespaces'>;
  readonly valueSets: FieldValueSets;
}

/**
 * The `$jsonSchema` of a root model's documents: the model's fields and embedded models, and for a model with variants one `oneOf` branch per variant, by discriminator value in code unit order. Prisma writes this order into every contract, so it must not change.
 */
export function deriveModelJsonSchema(
  modelName: string,
  model: ValidatorModel,
  sources: ModelValidatorSources,
): Record<string, unknown> {
  const schemaSources = sourcesFor(sources, modelKey(modelName));
  if (!model.discriminator || !model.variants) {
    return deriveObjectSchema(modelShape(model), schemaSources, { isDocument: true });
  }

  const variants = Object.entries(model.variants)
    .sort(([a], [b]) => compareCodeUnits(a, b))
    .map(([discriminatorValue, variant]) => {
      const variantModel = sources.models[variant.model];
      assertDefined(variantModel, `Variant model "${variant.model}" of "${modelName}" is missing`);
      return { discriminatorValue, modelName: variant.model, ...modelShape(variantModel) };
    });
  return polymorphicSchema(
    modelShape(model),
    ownStoredNameOf(model, model.discriminator.field),
    variants,
    schemaSources,
  );
}
