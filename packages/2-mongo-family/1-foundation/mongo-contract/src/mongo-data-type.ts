/**
 * Mongo data types: a data type with the BSON types a value of it is stored as. A type stored as
 * more than one BSON type lists each, and a type that accepts any BSON value lists none.
 *
 * ADR 254.
 */

import type { JsonValue } from '@internal/contract/types';
import type {
  DataType,
  DataTypeParams,
  DataTypeParamsProblem,
  DataTypeSpec,
  TypeLookups,
} from '@internal/framework-components/codec';
import { dataType, dataTypeParamsProblem } from '@internal/framework-components/codec';
import { ifDefined } from '@internal/utils/defined';
import { structuredError } from '@internal/utils/structured-error';

/**
 * The value a migration writes into the existing documents that lack a new required field: the
 * update expression that stores it with the type's BSON type, and the value as messages show it.
 */
export interface MongoTemporaryValue {
  readonly expression: JsonValue;
  readonly text: string;
}

/**
 * Values that a field of a data type accepts from another program beside the BSON types that Prisma writes: those of `bsonType` in the range and, with `whole`, without a fraction. The data type holds each of them exactly, and its codecs read it.
 */
export interface MongoAcceptedValues {
  readonly bsonType: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly whole?: true;
}

export type MongoDataTypeSpec<Params extends DataTypeParams = DataTypeParams> =
  DataTypeSpec<Params> & {
    readonly bsonTypes: readonly string[];
    readonly accepts?: readonly MongoAcceptedValues[];
    readonly temporaryValue?: MongoTemporaryValue;
  };

export interface MongoDataTypeFacts {
  /** The BSON types that Prisma writes. */
  readonly bsonTypes: readonly string[];
  readonly accepts?: readonly MongoAcceptedValues[];
  readonly temporaryValue?: MongoTemporaryValue;
}

export interface MongoDataType extends DataType {
  readonly mongo: MongoDataTypeFacts;
}

const NUMBER_BSON_TYPES: ReadonlySet<string> = new Set(['int', 'long', 'double', 'decimal']);

/** What is wrong with the values a data type declares in `accepts`, and what to write instead. */
function acceptsProblem({
  bsonTypes,
  accepts = [],
}: Pick<MongoDataTypeFacts, 'bsonTypes' | 'accepts'>): string | undefined {
  if (accepts.length === 0) return undefined;
  if (bsonTypes.length === 0) {
    return 'its "bsonTypes" is empty, so a field accepts any value already. Leave out "accepts", or name in "bsonTypes" the BSON types that the codec writes.';
  }
  const seen = new Set<string>();
  for (const { bsonType, minimum, maximum, whole } of accepts) {
    if (bsonType === 'number' || bsonTypes.includes('number')) {
      return '"number" stands for several BSON types. Write one entry for each of "int", "long", "double" and "decimal" that applies.';
    }
    if (bsonTypes.includes(bsonType)) {
      return `"${bsonType}" is in "bsonTypes" too, so a field accepts every value of it already. Leave it out of "accepts".`;
    }
    if (seen.has(bsonType)) {
      return `"${bsonType}" is there twice. Write one entry for each BSON type.`;
    }
    seen.add(bsonType);
    const hasCondition = minimum !== undefined || maximum !== undefined || whole !== undefined;
    if (hasCondition && !NUMBER_BSON_TYPES.has(bsonType)) {
      return `"${bsonType}" is not a number type, and "minimum", "maximum" and "whole" apply only to numbers. Leave them out.`;
    }
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
      return `the "minimum" of "${bsonType}" is above its "maximum", so no value fits. Write the smaller number as "minimum".`;
    }
  }
  return undefined;
}

export function mongoDataType<Params extends DataTypeParams = DataTypeParams>(
  id: string,
  spec: MongoDataTypeSpec<Params>,
): MongoDataType {
  const { bsonTypes, accepts, temporaryValue } = spec;
  const problem = acceptsProblem(spec);
  if (problem !== undefined) {
    throw structuredError(
      'CONTRACT.DATA_TYPE_ACCEPTS_INVALID',
      `Data type "${id}" declares "accepts" wrongly: ${problem}`,
      { meta: { dataType: id } },
    );
  }
  return {
    ...dataType(id, spec),
    mongo: {
      bsonTypes: [...bsonTypes],
      ...ifDefined(
        'accepts',
        accepts?.map((values) => ({ ...values })),
      ),
      ...ifDefined('temporaryValue', temporaryValue),
    },
  };
}

export function isMongoDataType(type: DataType): type is MongoDataType {
  return 'mongo' in type;
}

/**
 * The BSON types a value of the codec `codecId` is stored as, read from the data type the codec
 * represents; undefined when the stack registers no such codec or Mongo data type.
 */
export function bsonTypesOfCodec(
  codecId: string,
  lookups: TypeLookups,
): readonly string[] | undefined {
  const type = dataTypeOfCodec(codecId, lookups);
  return type !== undefined && isMongoDataType(type) ? type.mongo.bsonTypes : undefined;
}

/** The values beside {@link bsonTypesOfCodec} that a field of the codec `codecId` accepts. */
export function acceptedValuesOfCodec(
  codecId: string,
  lookups: TypeLookups,
): readonly MongoAcceptedValues[] {
  const type = dataTypeOfCodec(codecId, lookups);
  return type !== undefined && isMongoDataType(type) ? (type.mongo.accepts ?? []) : [];
}

/** The temporary value of the data type the codec `codecId` represents, when it has one. */
export function temporaryValueOfCodec(
  codecId: string,
  lookups: TypeLookups,
): MongoTemporaryValue | undefined {
  const type = dataTypeOfCodec(codecId, lookups);
  return type !== undefined && isMongoDataType(type) ? type.mongo.temporaryValue : undefined;
}

/** What is wrong with the type parameters `typeParams` for the data type the codec `codecId` represents, or undefined when it accepts them or the stack registers no such codec or data type. The Mongo contract builder checks each field with it: the type parameters a field carries reach only the TypeScript types and the emitted `contract.d.ts`, so nothing later checks them. */
export function codecTypeParamsProblem(
  codecId: string,
  typeParams: Readonly<Record<string, unknown>>,
  lookups: TypeLookups,
): DataTypeParamsProblem | undefined {
  const type = dataTypeOfCodec(codecId, lookups);
  return type === undefined ? undefined : dataTypeParamsProblem(type, typeParams);
}

/** Whether the data type the codec `codecId` represents stores `json`; true when the stack registers no such codec or data type. */
export function codecStoresValue(codecId: string, json: JsonValue, lookups: TypeLookups): boolean {
  const type = dataTypeOfCodec(codecId, lookups);
  if (type === undefined) return true;
  try {
    type.fromContract(json, {});
    return true;
  } catch {
    return false;
  }
}

function dataTypeOfCodec(codecId: string, lookups: TypeLookups): DataType | undefined {
  const descriptor = lookups.codecLookup.descriptorFor(codecId);
  return descriptor === undefined ? undefined : lookups.dataTypeLookup.get(descriptor.dataType);
}
