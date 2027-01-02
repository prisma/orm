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

export function mongoDataType<Params extends DataTypeParams = DataTypeParams>(
  id: string,
  spec: MongoDataTypeSpec<Params>,
): MongoDataType {
  const { bsonTypes, accepts, temporaryValue } = spec;
  return {
    ...dataType(id, spec),
    mongo: {
      bsonTypes: [...bsonTypes],
      ...ifDefined('accepts', accepts),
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
