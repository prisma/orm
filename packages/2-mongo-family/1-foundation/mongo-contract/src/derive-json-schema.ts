import type { JsonValue, StorageBase } from '@internal/contract/types';
import { valueObjectAt } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import { assertDefined } from '@internal/utils/assertions';
import type {
  MongoDocumentField,
  MongoDocumentFields,
  MongoDocumentShape,
} from './collection-document-shapes';
import { bsonTypesOfCodec } from './mongo-data-type';
import { recursiveGroupsOf, valueObjectKey } from './recursive-groups';

/**
 * The permitted values a field's value set restricts it to, keyed by the value set's name — the
 * storage `entries.valueSet` slot. The validator's `enum` keyword is sourced from these, not from
 * `domain.enum`.
 */
export type FieldValueSets = Record<string, { readonly values: readonly JsonValue[] }>;

export interface JsonSchemaSources {
  readonly lookups: TypeLookups;
  /** The storage the value objects are read from, at the coordinate each field names. */
  readonly storage: Pick<StorageBase, 'namespaces'>;
  readonly valueSets: FieldValueSets;
}

interface SchemaSources extends JsonSchemaSources {
  /** The recursive group of each value object in one, from {@link recursiveGroupsOf}. */
  readonly groups: ReadonlyMap<string, number>;
  /** The recursive groups entered on the path from the root to the schema being written. */
  readonly enteredGroups: ReadonlySet<number>;
}

/**
 * `$jsonSchema` has no references, so a value object that contains itself, directly or through others, cannot be described at every depth. The validator describes the value object through which a path enters a recursive group in full, and accepts any object for each field below it that refers back into that group. So each group is written out once for each place a document enters it, and no valid document is refused.
 */
const OPEN_OBJECT: Record<string, unknown> = { bsonType: 'object' };

function valueObjectSchema(
  key: string,
  fields: MongoDocumentFields,
  sources: SchemaSources,
): Record<string, unknown> {
  const group = sources.groups.get(key);
  if (group === undefined) return closedObjectSchema(fields, sources);
  if (sources.enteredGroups.has(group)) return OPEN_OBJECT;
  return closedObjectSchema(fields, {
    ...sources,
    enteredGroups: new Set([...sources.enteredGroups, group]),
  });
}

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

function anyValueSchema(field: MongoDocumentField): Record<string, unknown> {
  if ('many' in field && field.many) {
    return { bsonType: field.nullable ? ['null', 'array'] : 'array', items: {} };
  }
  return {};
}

function fieldSchema(
  field: MongoDocumentField,
  sources: SchemaSources,
): Record<string, unknown> | undefined {
  const { lookups, valueSets } = sources;
  if (field.type.kind === 'scalar') {
    const bsonTypes = bsonTypesOfCodec(field.type.codecId, lookups);
    assertDefined(
      bsonTypes,
      `Field codec "${field.type.codecId}" has no MongoDB data type; the authoring surface refuses such a field before it derives the validator`,
    );
    if (bsonTypes.length === 0) return anyValueSchema(field);
    const bsonType = bsonTypeKeyword(bsonTypes);

    const enumValues =
      field.valueSet !== undefined ? (valueSets[field.valueSet.entityName]?.values ?? null) : null;

    if (field.many) {
      const items: Record<string, unknown> = {
        bsonType: field.many.elementNullable ? ['null', bsonType] : bsonType,
      };
      if (enumValues) {
        items['enum'] = field.many.elementNullable ? [...enumValues, null] : enumValues;
      }
      return { bsonType: field.nullable ? ['null', 'array'] : 'array', items };
    }

    if (field.nullable) {
      const s: Record<string, unknown> = { bsonType: bsonTypeKeyword(withNull(bsonTypes)) };
      if (enumValues) s['enum'] = [...enumValues, null];
      return s;
    }

    const s: Record<string, unknown> = { bsonType };
    if (enumValues) s['enum'] = enumValues;
    return s;
  }

  const schema = nestedObjectSchema(field.type, sources);
  if (schema === undefined) return undefined;
  // An embedded model may be absent, but validators have never accepted null for one.
  const acceptsNull = field.nullable && field.type.kind !== 'document';
  if (field.many) {
    return {
      bsonType: acceptsNull ? ['null', 'array'] : 'array',
      items: field.many.elementNullable ? { oneOf: [{ bsonType: 'null' }, schema] } : schema,
    };
  }
  return acceptsNull ? { oneOf: [{ bsonType: 'null' }, schema] } : schema;
}

function nestedObjectSchema(
  type: MongoDocumentField['type'],
  sources: SchemaSources,
): Record<string, unknown> | undefined {
  if (type.kind === 'document') return documentSchema(type, sources);
  if (type.kind !== 'valueObject') return undefined;
  const valueObject = valueObjectAt(sources.storage, type);
  return valueObject && valueObjectSchema(valueObjectKey(type), valueObject.fields, sources);
}

/** The `properties` of an object with `fields`, and its `required`, which is absent when empty because MongoDB refuses an empty list. */
function propertiesOf(
  fields: MongoDocumentFields,
  sources: SchemaSources,
): { readonly properties: Record<string, unknown>; readonly required?: readonly string[] } {
  const described = Object.entries(fields).flatMap(([name, field]) => {
    const schema = fieldSchema(field, sources);
    return schema === undefined ? [] : [{ name, schema, nullable: field.nullable }];
  });
  const required = described.flatMap(({ name, nullable }) => (nullable ? [] : [name])).sort();
  return {
    properties: Object.fromEntries(described.map(({ name, schema }) => [name, schema])),
    ...(required.length > 0 ? { required } : {}),
  };
}

function closedObjectSchema(
  fields: MongoDocumentFields,
  sources: SchemaSources,
): Record<string, unknown> {
  const { properties, ...required } = propertiesOf(fields, sources);
  return { bsonType: 'object', properties, additionalProperties: false, ...required };
}

function documentSchema(
  { fields, discriminator, variants }: MongoDocumentShape,
  sources: SchemaSources,
): Record<string, unknown> {
  if (variants === undefined) return closedObjectSchema(fields, sources);
  const base = propertiesOf(fields, sources);
  const oneOf = Object.entries(variants).map(([value, variant]) => {
    const { properties, required = [] } = propertiesOf(variant.fields, sources);
    return {
      properties: { ...base.properties, [discriminator]: { enum: [value] }, ...properties },
      required: [discriminator, ...required].sort(),
      additionalProperties: false,
    };
  });
  return { bsonType: 'object', ...base, ...(oneOf.length > 0 ? { oneOf } : {}) };
}

/**
 * The `$jsonSchema` of one kind of root document: its fields, and one `oneOf` branch per variant when it has them.
 */
export function documentJsonSchema(
  shape: MongoDocumentShape,
  sources: JsonSchemaSources,
): Record<string, unknown> {
  return documentSchema(shape, {
    ...sources,
    groups: recursiveGroupsOf(sources.storage, {}),
    enteredGroups: new Set(),
  });
}
