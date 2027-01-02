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
 * Values of one more BSON type that a field accepts, because another program may have stored them. `minimum` and `maximum` are inclusive, and `whole` excludes fractions. Declare only values that the data type holds exactly and its codecs read.
 */
export interface MongoAcceptedValues {
  readonly bsonType: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly whole?: true;
}

/**
 * The form of the text that a data type stores. Every text that its codecs write has to match `pattern`, and they have to read every text that matches it. The pattern is copied unchanged into the validator of each field, so a change to it changes the storage hash of every contract with such a field. It has to begin with `^`. MongoDB reads it with PCRE, where `$` also matches before a final line break, so end it with `$(?!\\n)`, as written in a string literal.
 */
export interface MongoTextForm {
  readonly pattern: string;
  /** A text that matches, for messages. */
  readonly example: string;
}

export type MongoDataTypeSpec<Params extends DataTypeParams = DataTypeParams> =
  DataTypeSpec<Params> & {
    readonly bsonTypes: readonly string[];
    readonly accepts?: readonly MongoAcceptedValues[];
    readonly textForm?: MongoTextForm;
    readonly temporaryValue?: MongoTemporaryValue;
  };

export interface MongoDataTypeFacts {
  /** The BSON types that Prisma writes. */
  readonly bsonTypes: readonly string[];
  readonly accepts?: readonly MongoAcceptedValues[];
  readonly textForm?: MongoTextForm;
  readonly temporaryValue?: MongoTemporaryValue;
}

export interface MongoDataType extends DataType {
  readonly mongo: MongoDataTypeFacts;
}

const NUMBER_BSON_TYPES: ReadonlySet<string> = new Set(['int', 'long', 'double', 'decimal']);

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
    if (bsonType === 'null') {
      return '"null" is not for a data type to accept, because each field says whether its value may be null. Leave it out of "accepts", and make the field optional.';
    }
    if (bsonTypes.includes('number')) {
      return 'its "bsonTypes" has "number", which stands for several BSON types. Write there those of "int", "long", "double" and "decimal" that the codec writes.';
    }
    if (bsonType === 'number') {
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

const UNESCAPED_DOLLAR_AT_END = /(?<!\\)(?:\\\\)*\$$/;

function compiled(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return undefined;
  }
}

function textFormDeclarationProblem({
  bsonTypes,
  accepts = [],
  textForm,
}: Pick<MongoDataTypeFacts, 'bsonTypes' | 'accepts' | 'textForm'>): string | undefined {
  if (textForm === undefined) return undefined;
  if (bsonTypes.length !== 1 || bsonTypes[0] !== 'string') {
    return 'its "bsonTypes" has to be exactly ["string"], because a pattern says nothing about a value of another type. Leave out "textForm", or store the value as a string.';
  }
  if (accepts.length > 0) {
    return 'it declares "accepts" too, and a validator can\'t say both. Leave one of them out.';
  }
  const expression = compiled(textForm.pattern);
  if (expression === undefined) {
    return 'its "pattern" is not a regular expression that JavaScript can read with the flag "u". Correct it, and try it on a MongoDB server too.';
  }
  if (!textForm.pattern.startsWith('^')) {
    return 'its "pattern" doesn\'t begin with "^", so a field would accept other text before the value. Write "^" at its start.';
  }
  if (UNESCAPED_DOLLAR_AT_END.test(textForm.pattern)) {
    return 'its "pattern" ends in "$", which in MongoDB also matches before a final line break. Write "$(?!\\\\n)" at its end, as in a string literal.';
  }
  return expression.test(textForm.example)
    ? undefined
    : `its "example" ${JSON.stringify(textForm.example)} doesn't match its "pattern". If the codec stores such a text, correct the "pattern". Otherwise, give as "example" a text that the codec stores.`;
}

export function mongoDataType<Params extends DataTypeParams = DataTypeParams>(
  id: string,
  spec: MongoDataTypeSpec<Params>,
): MongoDataType {
  const { bsonTypes, accepts, textForm, temporaryValue } = spec;
  const problem = acceptsProblem(spec);
  if (problem !== undefined) {
    throw structuredError(
      'CONTRACT.DATA_TYPE_ACCEPTS_INVALID',
      `Data type "${id}" declares "accepts" wrongly: ${problem}`,
      { meta: { dataType: id } },
    );
  }
  const wrongForm = textFormDeclarationProblem(spec);
  if (wrongForm !== undefined) {
    throw structuredError(
      'CONTRACT.DATA_TYPE_TEXT_FORM_INVALID',
      `Data type "${id}" declares "textForm" wrongly: ${wrongForm}`,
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
      ...ifDefined('textForm', textForm === undefined ? undefined : { ...textForm }),
      ...ifDefined('temporaryValue', temporaryValue),
    },
  };
}

export function isMongoDataType(type: DataType): type is MongoDataType {
  return 'mongo' in type;
}

/**
 * The BSON types in which Prisma stores a value of the codec `codecId`, read from the data type the
 * codec represents; undefined when the stack registers no such codec or Mongo data type.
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

/** The form of the text that a field of the codec `codecId` stores, when its data type declares one. */
export function textFormOfCodec(codecId: string, lookups: TypeLookups): MongoTextForm | undefined {
  const type = dataTypeOfCodec(codecId, lookups);
  return type !== undefined && isMongoDataType(type) ? type.mongo.textForm : undefined;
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
