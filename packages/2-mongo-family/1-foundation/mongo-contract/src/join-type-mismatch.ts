import type { ContractField } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import { binarySubtypeOfCodec, bsonTypesOfCodec } from './mongo-data-type';

const NUMBER_BSON_TYPES: ReadonlySet<string> = new Set([
  'int',
  'long',
  'double',
  'decimal',
  'number',
]);

const NO_VALUE_BSON_TYPES: ReadonlySet<string> = new Set(['null', 'undefined']);

/** The BSON types of two joined fields that share no value, with the binary subtypes when both fields have one, as in `binData subtype 4`. A list gives the types of its elements. */
export interface JoinTypeMismatch {
  readonly localTypes: readonly string[];
  readonly targetTypes: readonly string[];
}

type JoinedField = Pick<ContractField, 'type'>;

/**
 * The BSON types a field's values can have, or undefined when they are not known: for a codec that stores any BSON value, one no pack provides, and one that can store an array, since `$lookup` matches each element and the codec does not declare their types.
 */
function knownBsonTypesOf(field: JoinedField, lookups: TypeLookups): readonly string[] | undefined {
  if (field.type.kind !== 'scalar') {
    return field.type.kind === 'valueObject' ? ['object'] : undefined;
  }
  const types = bsonTypesOfCodec(field.type.codecId, lookups);
  if (types === undefined || types.includes('array')) return undefined;
  const valueTypes = types.filter((bsonType) => !NO_VALUE_BSON_TYPES.has(bsonType));
  return valueTypes.length === 0 ? undefined : valueTypes;
}

function binarySubtypeOf({ type }: JoinedField, lookups: TypeLookups): number | undefined {
  return type.kind === 'scalar' ? binarySubtypeOfCodec(type.codecId, lookups) : undefined;
}

function withBinarySubtype(types: readonly string[], subtype: number): readonly string[] {
  return types.map((bsonType) =>
    bsonType === 'binData' ? `binData subtype ${subtype}` : bsonType,
  );
}

function comparisonTypeOf(bsonType: string): string {
  if (bsonType === 'symbol') return 'string';
  return NUMBER_BSON_TYPES.has(bsonType) ? 'number' : bsonType;
}

/**
 * The BSON types of two joined fields when no value of one can equal a value of the other, or undefined when some can or it is not known. MongoDB compares int, long, double and decimal with each other, and a symbol with a string. Binary values of different subtypes are never equal. Null does not count: `$lookup` matches it to every document that lacks the other field, which relates no two documents.
 */
export function joinTypeMismatchOf(
  local: JoinedField,
  target: JoinedField,
  lookups: TypeLookups,
): JoinTypeMismatch | undefined {
  let localTypes = knownBsonTypesOf(local, lookups);
  let targetTypes = knownBsonTypesOf(target, lookups);
  if (localTypes === undefined || targetTypes === undefined) return undefined;
  const localSubtype = binarySubtypeOf(local, lookups);
  const targetSubtype = binarySubtypeOf(target, lookups);
  if (localSubtype !== undefined && targetSubtype !== undefined) {
    localTypes = withBinarySubtype(localTypes, localSubtype);
    targetTypes = withBinarySubtype(targetTypes, targetSubtype);
  }
  const comparable = new Set(localTypes.map(comparisonTypeOf));
  return targetTypes.some((bsonType) => comparable.has(comparisonTypeOf(bsonType)))
    ? undefined
    : { localTypes, targetTypes };
}
