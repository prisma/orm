import type { ContractField } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import { ifDefined } from '@internal/utils/defined';
import { binarySubtypeOfCodec, bsonTypesOfCodec } from './mongo-data-type';

const NUMBER_BSON_TYPES: ReadonlySet<string> = new Set([
  'int',
  'long',
  'double',
  'decimal',
  'number',
]);

const NO_VALUE_BSON_TYPES: ReadonlySet<string> = new Set(['null', 'undefined']);

/** The BSON types of two joined fields whose values can never be equal. For a list field, these are the types of its elements. */
export interface JoinTypeMismatch {
  readonly localTypes: readonly string[];
  readonly targetTypes: readonly string[];
  /** The binary subtype of every local value. Given only when both fields have a fixed one. */
  readonly localBinarySubtype?: number;
  /** The binary subtype of every target value. Given only when both fields have a fixed one. */
  readonly targetBinarySubtype?: number;
}

type JoinedField = Pick<ContractField, 'type'>;

/**
 * The BSON types a field's values can have, without null. Undefined when they are not known: the codec accepts any BSON value, no pack provides the codec, or the codec can store an array. `$lookup` compares an array's elements, and a codec does not declare their types.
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

/** The name under which two BSON types are equal when MongoDB can find their values equal. */
function comparisonTypeOf(bsonType: string, binarySubtype: number | undefined): string {
  if (bsonType === 'symbol') return 'string';
  if (bsonType === 'binData' && binarySubtype !== undefined) return `binData ${binarySubtype}`;
  return NUMBER_BSON_TYPES.has(bsonType) ? 'number' : bsonType;
}

/**
 * The BSON types of two joined fields when no value of one can equal a value of the other. Returns undefined when a match is possible or the types are not known. MongoDB compares int, long, double and decimal with each other, and a symbol with a string. Binary values of different subtypes are never equal. Null is ignored: `$lookup` matches null to every document that lacks the other field, but that is not a real link between two documents.
 */
export function joinTypeMismatchOf(
  local: JoinedField,
  target: JoinedField,
  lookups: TypeLookups,
): JoinTypeMismatch | undefined {
  const localTypes = knownBsonTypesOf(local, lookups);
  const targetTypes = knownBsonTypesOf(target, lookups);
  if (localTypes === undefined || targetTypes === undefined) return undefined;
  const localSubtype = binarySubtypeOf(local, lookups);
  const targetSubtype = binarySubtypeOf(target, lookups);
  const areSubtypesKnown = localSubtype !== undefined && targetSubtype !== undefined;
  const localBinarySubtype = areSubtypesKnown ? localSubtype : undefined;
  const targetBinarySubtype = areSubtypesKnown ? targetSubtype : undefined;
  const comparable = new Set(
    localTypes.map((bsonType) => comparisonTypeOf(bsonType, localBinarySubtype)),
  );
  return targetTypes.some((bsonType) =>
    comparable.has(comparisonTypeOf(bsonType, targetBinarySubtype)),
  )
    ? undefined
    : {
        localTypes,
        targetTypes,
        ...ifDefined('localBinarySubtype', localBinarySubtype),
        ...ifDefined('targetBinarySubtype', targetBinarySubtype),
      };
}
