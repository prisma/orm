/**
 * The MySQL target's codecs. The driver hands every column to a codec as text, or bytes for a binary column (ADR 155), so each `fromWire` reads that text; `toWire` writes the value MySQL reads for a parameter.
 */

import type { JsonValue } from '@internal/contract/types';
import {
  type CodecCallContext,
  type CodecInstanceContext,
  type DataTypeValue,
  decimalTextBigintLiteral,
  decimalTextNumberLiteral,
  floatNumberLiteral,
  readJsonIntegerText,
  refuseJsonValue,
  renderTsLiteral,
  SAFE_INTEGER_BIGINT_RANGE,
} from '@internal/framework-components/codec';
import { sqlRawDataType } from '@internal/sql-contract/data-type';
import {
  CastExpr,
  type ProjectionExpr,
  SqlCharCodec,
  type SqlCodecCallContext,
  SqlRawCodec,
  SqlVarcharCodec,
  SyncCodecImpl,
  sqlCharDescriptor,
  sqlRawDescriptor,
  sqlVarcharDescriptor,
} from '@internal/sql-relational-core/ast';
import { hasDigitsBelowAMillisecond } from '@internal/type-implementations/date';
import { mysqlBooleanDescriptor } from './boolean-codec';
import { identityJsonProjection, MysqlCodecDescriptor, mysqlCodec } from './codec-descriptor';
import {
  MYSQL_BIGINT_CODEC_ID,
  MYSQL_BIGINT_NUMBER_CODEC_ID,
  MYSQL_DATETIME_CODEC_ID,
  MYSQL_DOUBLE_CODEC_ID,
  MYSQL_ENUM_CODEC_ID,
  MYSQL_INT_CODEC_ID,
  MYSQL_TEXT_CODEC_ID,
} from './codec-ids';
import {
  mysqlBigint,
  mysqlChar,
  mysqlDatetime,
  mysqlDatetimeParams,
  mysqlDatetimeText,
  mysqlDouble,
  mysqlEnum,
  mysqlEnumParams,
  mysqlInt,
  mysqlText,
  mysqlVarchar,
} from './data-types';
import {
  mysqlDateStringDescriptor,
  mysqlDateTemporalDescriptor,
  mysqlDatetimeStringDescriptor,
  mysqlDatetimeTemporalDescriptor,
  mysqlDurationStringDescriptor,
  mysqlTimeStringDescriptor,
  mysqlTimestampDateDescriptor,
  mysqlTimestampStringDescriptor,
  mysqlTimestampTemporalDescriptor,
  mysqlTimeTemporalDescriptor,
} from './date-time-codecs';
import {
  dateOfWireText,
  roundedDownToPrecision,
  storedWithinPrecision,
  wireTextOfDate,
} from './date-time-values';
import { mysqlDecimalBigNumberDescriptor } from './decimal-bignumber-codec';
import { mysqlDecimalDescriptor } from './decimal-codec';
import { errorColumnUnreadable, errorColumnUnwritable, mysqlError } from './errors';
import { mysqlJsonDescriptor } from './json-codec';
import { mysqlLongblobDescriptor } from './longblob-codec';

const DECIMAL_INTEGER = /^-?\d+$/;
/** A double as MySQL and MariaDB print it: `1.5`, `-2`, `9.007199254740992e15`. */
const DOUBLE_TEXT = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const BIGINT_MIN = -(2n ** 63n);
const BIGINT_MAX = 2n ** 63n - 1n;

/** Projects a bigint as its decimal text: a JSON number past 2^53 would lose digits when JavaScript parses the include. */
const textJsonProjection = (expression: ProjectionExpr): ProjectionExpr =>
  CastExpr.as(expression, 'CHAR');

function decodeFailed(codecId: string, expected: string, received: unknown): never {
  throw mysqlError('RUNTIME.DECODE_FAILED', `${codecId} wire value must be ${expected}`, {
    meta: { codecId, received: String(received) },
  });
}

function encodeFailed(codecId: string, expected: string, received: unknown): never {
  throw mysqlError('RUNTIME.ENCODE_FAILED', `${codecId} value must be ${expected}`, {
    meta: { codecId, received: String(received) },
  });
}

export const mysqlSqlCharDescriptor = mysqlCodec(sqlCharDescriptor, {
  dataType: mysqlChar,
  renderValueLiteral: renderTsLiteral,
  jsonProjection: identityJsonProjection,
  factory: (descriptor, dataType, params) => () => new SqlCharCodec(descriptor, dataType, params),
});

export const mysqlSqlVarcharDescriptor = mysqlCodec(sqlVarcharDescriptor, {
  dataType: mysqlVarchar,
  renderValueLiteral: renderTsLiteral,
  jsonProjection: identityJsonProjection,
  factory: (descriptor, dataType, params) => () =>
    new SqlVarcharCodec(descriptor, dataType, params),
});

export const mysqlSqlRawDescriptor = mysqlCodec(sqlRawDescriptor, {
  dataType: sqlRawDataType,
  jsonProjection: () => {
    throw mysqlError(
      'RUNTIME.AST_UNSUPPORTED',
      'Reading a raw column inside an include is not yet supported on MySQL and MariaDB.',
      {
        why: "An include reads its rows as JSON, and Prisma cannot yet write a raw column's value into that JSON on MySQL and MariaDB.",
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Leave the raw column out of the include's select, and read it with its own query.",
          },
        ],
        meta: { feature: 'Reading a raw column inside an include' },
      },
    );
  },
  factory: (descriptor, dataType, params) => () => new SqlRawCodec(descriptor, dataType, params),
});

export class MysqlTextCodec extends SyncCodecImpl<
  typeof MYSQL_TEXT_CODEC_ID,
  readonly ['equality', 'order', 'textual'],
  string,
  string
> {
  toWireSync(value: string, _ctx: CodecCallContext): string {
    return value;
  }
  fromWireSync(wire: string, _ctx: CodecCallContext): string {
    return wire;
  }
  fromDataTypeValue(value: DataTypeValue<string>): string {
    return value.value;
  }
  toDataTypeValue(input: string): DataTypeValue {
    return this.dataTypeValueOf(input);
  }
}

export class MysqlTextDescriptor extends MysqlCodecDescriptor<void> {
  override readonly dataType = mysqlText.id;
  override readonly codecId = MYSQL_TEXT_CODEC_ID;
  override readonly traits = ['equality', 'order', 'textual'] as const;
  override readonly paramsSchema = undefined;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return renderTsLiteral(value);
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return identityJsonProjection(expression);
  }
  override factory(): (ctx: CodecInstanceContext) => MysqlTextCodec {
    return () => new MysqlTextCodec(this, mysqlText);
  }
}

export const mysqlTextDescriptor = new MysqlTextDescriptor();

/** A MySQL `int` as a JavaScript number. A row carries it as decimal text, and an include's JSON as a number. */
export class MysqlIntCodec extends SyncCodecImpl<
  typeof MYSQL_INT_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  number,
  number,
  string | number
> {
  toWireSync(value: number, _ctx: CodecCallContext): number {
    if (!Number.isSafeInteger(value)) {
      return encodeFailed(MYSQL_INT_CODEC_ID, 'an integer', value);
    }
    return value;
  }
  fromWireSync(wire: string | number, _ctx: CodecCallContext): number {
    if (typeof wire === 'number') return wire;
    if (!DECIMAL_INTEGER.test(wire)) {
      return decodeFailed(MYSQL_INT_CODEC_ID, 'the decimal text of an integer', wire);
    }
    return Number(wire);
  }
  fromDataTypeValue(value: DataTypeValue<number>): number {
    return value.value;
  }
  toDataTypeValue(input: number): DataTypeValue {
    return this.dataTypeValueOf(input);
  }
}

export class MysqlIntDescriptor extends MysqlCodecDescriptor<void> {
  override readonly dataType = mysqlInt.id;
  override readonly codecId = MYSQL_INT_CODEC_ID;
  override readonly traits = ['equality', 'order', 'numeric'] as const;
  override readonly paramsSchema = undefined;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return renderTsLiteral(value);
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return identityJsonProjection(expression);
  }
  override factory(): (ctx: CodecInstanceContext) => MysqlIntCodec {
    return () => new MysqlIntCodec(this, mysqlInt);
  }
}

export const mysqlIntDescriptor = new MysqlIntDescriptor();

/** A MySQL `bigint` as a JavaScript bigint. A row, an include's JSON and a parameter carry it as decimal text, as the Postgres `int8` codec does; MySQL reads a text parameter beside a `bigint` column exactly. */
export class MysqlBigintCodec extends SyncCodecImpl<
  typeof MYSQL_BIGINT_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  bigint,
  bigint,
  string | bigint
> {
  /** The bigint itself: the driver writes it as bare digits, which MySQL reads as an exact integer even beside an expression, where it compares quoted text as a double. */
  toWireSync(value: bigint, _ctx: CodecCallContext): bigint {
    if (typeof value !== 'bigint' || value < BIGINT_MIN || value > BIGINT_MAX) {
      return encodeFailed(
        MYSQL_BIGINT_CODEC_ID,
        `a bigint from ${BIGINT_MIN} to ${BIGINT_MAX}`,
        value,
      );
    }
    return value;
  }
  fromWireSync(wire: string | bigint, _ctx: CodecCallContext): bigint {
    if (typeof wire === 'bigint') return wire;
    if (!DECIMAL_INTEGER.test(wire)) {
      return decodeFailed(MYSQL_BIGINT_CODEC_ID, 'the decimal text of an integer', wire);
    }
    return BigInt(wire);
  }
  fromDataTypeValue(value: DataTypeValue<string>): bigint {
    return BigInt(value.value);
  }
  toDataTypeValue(input: bigint): DataTypeValue {
    return this.dataTypeValueOf(input.toString());
  }
}

export class MysqlBigintDescriptor extends MysqlCodecDescriptor<void> {
  override readonly dataType = mysqlBigint.id;
  override readonly codecId = MYSQL_BIGINT_CODEC_ID;
  override readonly traits = ['equality', 'order', 'numeric'] as const;
  override readonly paramsSchema = undefined;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return decimalTextBigintLiteral(value);
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return textJsonProjection(expression);
  }
  override factory(): (ctx: CodecInstanceContext) => MysqlBigintCodec {
    return () => new MysqlBigintCodec(this, mysqlBigint);
  }
}

export const mysqlBigintDescriptor = new MysqlBigintDescriptor();

const SAFE_INTEGER_ADVICE =
  'Read the column as BigInt, which reads a JavaScript bigint, or keep its values within ±(2^53 − 1).';

/** A value read without a column is an aggregate's result, an aggregate in an include, a computed projection or a raw query's column; the codec cannot tell which, so the advice names each. */
const SAFE_INTEGER_RESULT_ADVICE =
  "Use an aggregate's BigInt form, such as sumBigInt or countBigInt; for a column's value, such as its min or max, declare the field BigInt, or read it as mysql/bigint@1 in a raw query.";

function safeIntegerToWrite(value: number, ctx: SqlCodecCallContext): number {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  throw errorColumnUnwritable({
    codecId: MYSQL_BIGINT_NUMBER_CODEC_ID,
    received: String(value),
    column: ctx.column,
    holds: 'integers read as JavaScript numbers, within ±(2^53 − 1)',
    nextActions: [{ kind: 'user-choice', label: SAFE_INTEGER_ADVICE }],
  });
}

function unreadableSafeInteger(wire: string | number, ctx: SqlCodecCallContext): never {
  throw errorColumnUnreadable({
    codecId: MYSQL_BIGINT_NUMBER_CODEC_ID,
    received: String(wire),
    column: ctx.column,
    notA: 'an integer within the safe integer range',
    reads: 'a JavaScript number, an integer within ±(2^53 − 1)',
    ...(ctx.column === undefined
      ? {
          why: 'The value does not fit a JavaScript number.',
          nextActions: [{ kind: 'user-choice', label: SAFE_INTEGER_RESULT_ADVICE }],
        }
      : { nextActions: [{ kind: 'user-choice', label: SAFE_INTEGER_ADVICE }] }),
  });
}

/** A MySQL `bigint`, or an integral `DECIMAL` such as a `SUM` of integers, as a JavaScript number. Both directions refuse a value outside ±(2^53 − 1) rather than round it, naming the column where the read knows it. A row and an include's JSON carry it as decimal text, so the range is checked before any digit is lost. */
export class MysqlBigintNumberCodec extends SyncCodecImpl<
  typeof MYSQL_BIGINT_NUMBER_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  number,
  number,
  string | number
> {
  toWireSync(value: number, ctx: SqlCodecCallContext): number {
    return safeIntegerToWrite(value, ctx);
  }
  fromWireSync(wire: string | number, ctx: SqlCodecCallContext): number {
    if (typeof wire === 'number') {
      return Number.isSafeInteger(wire) ? wire : unreadableSafeInteger(wire, ctx);
    }
    if (!DECIMAL_INTEGER.test(wire)) return unreadableSafeInteger(wire, ctx);
    const value = BigInt(wire);
    if (value < SAFE_INTEGER_BIGINT_RANGE.min || value > SAFE_INTEGER_BIGINT_RANGE.max) {
      return unreadableSafeInteger(wire, ctx);
    }
    return Number(value);
  }
  fromDataTypeValue(value: DataTypeValue<string>): number {
    return Number(
      readJsonIntegerText(MYSQL_BIGINT_NUMBER_CODEC_ID, value.value, SAFE_INTEGER_BIGINT_RANGE),
    );
  }
  toDataTypeValue(input: number): DataTypeValue {
    return this.dataTypeValueOf(String(safeIntegerToWrite(input, {})));
  }
}

export class MysqlBigintNumberDescriptor extends MysqlCodecDescriptor<void> {
  override readonly dataType = mysqlBigint.id;
  override readonly codecId = MYSQL_BIGINT_NUMBER_CODEC_ID;
  override readonly traits = ['equality', 'order', 'numeric'] as const;
  override readonly paramsSchema = undefined;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return decimalTextNumberLiteral(value);
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return textJsonProjection(expression);
  }
  override factory(): (ctx: CodecInstanceContext) => MysqlBigintNumberCodec {
    return () => new MysqlBigintNumberCodec(this, mysqlBigint);
  }
}

export const mysqlBigintNumberDescriptor = new MysqlBigintNumberDescriptor();

function finiteDoubleToWrite(value: number, ctx: SqlCodecCallContext): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw errorColumnUnwritable({
    codecId: MYSQL_DOUBLE_CODEC_ID,
    received: String(value),
    column: ctx.column,
    holds: 'finite numbers only: MySQL and MariaDB store no NaN or infinity',
    nextActions: [
      {
        kind: 'user-choice',
        label:
          'Write a finite number, or store NaN and infinity in another column, such as a nullable one left NULL.',
      },
    ],
  });
}

/** A MySQL `double` as a JavaScript number. A row carries it as the text MySQL prints, `1.5` or `9.007199254740992e15`, and an include's JSON as a number. MySQL and MariaDB hold no NaN or infinity, so the codec refuses to write one. */
export class MysqlDoubleCodec extends SyncCodecImpl<
  typeof MYSQL_DOUBLE_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  number,
  number,
  string | number
> {
  toWireSync(value: number, ctx: SqlCodecCallContext): number {
    return finiteDoubleToWrite(value, ctx);
  }
  fromWireSync(wire: string | number, ctx: SqlCodecCallContext): number {
    const value =
      typeof wire === 'number' ? wire : DOUBLE_TEXT.test(wire) ? Number(wire) : Number.NaN;
    if (Number.isFinite(value)) return value;
    throw errorColumnUnreadable({
      codecId: MYSQL_DOUBLE_CODEC_ID,
      received: typeof wire === 'string' ? JSON.stringify(wire) : String(wire),
      column: ctx.column,
      notA: 'a finite number',
      reads: 'the text MySQL and MariaDB print for a double, such as 1.5 or 9.007199254740992e15',
      nextActions: [
        { kind: 'user-choice', label: 'Read the column with a type that holds its value.' },
      ],
    });
  }
  fromDataTypeValue(value: DataTypeValue<number>): number {
    return value.value;
  }
  toDataTypeValue(input: number): DataTypeValue {
    return this.dataTypeValueOf(finiteDoubleToWrite(input, {}));
  }
}

export class MysqlDoubleDescriptor extends MysqlCodecDescriptor<void> {
  override readonly dataType = mysqlDouble.id;
  override readonly codecId = MYSQL_DOUBLE_CODEC_ID;
  override readonly traits = ['equality', 'order', 'numeric'] as const;
  override readonly paramsSchema = undefined;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return floatNumberLiteral(value);
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return identityJsonProjection(expression);
  }
  override factory(): (ctx: CodecInstanceContext) => MysqlDoubleCodec {
    return () => new MysqlDoubleCodec(this, mysqlDouble);
  }
}

export const mysqlDoubleDescriptor = new MysqlDoubleDescriptor();

/**
 * Reads the text MySQL sends for a `datetime` as the instant it names in UTC: the codec writes every value in UTC, so the column holds no time zone of its own.
 */
export function decodeMysqlDatetime(wire: string): Date {
  return dateOfWireText(MYSQL_DATETIME_CODEC_ID, wire);
}

/** The text MySQL reads for an instant in UTC, with millisecond digits. A `Date` outside the years a `datetime` holds is refused. */
export function encodeMysqlDatetime(value: Date): string {
  return wireTextOfDate(MYSQL_DATETIME_CODEC_ID, value, mysqlDatetimeText);
}

/** A MySQL `datetime` as a JavaScript `Date`, read and written in UTC. */
export class MysqlDatetimeCodec extends SyncCodecImpl<
  typeof MYSQL_DATETIME_CODEC_ID,
  readonly ['equality', 'order'],
  string,
  Date
> {
  toWireSync(value: Date, _ctx: CodecCallContext): string {
    return roundedDownToPrecision(encodeMysqlDatetime(value), this.dataTypeParams);
  }
  fromWireSync(wire: string, _ctx: CodecCallContext): Date {
    return decodeMysqlDatetime(wire);
  }
  fromDataTypeValue(value: DataTypeValue<string>): Date {
    const stored = storedWithinPrecision(this.id, value.value, this.dataTypeParams);
    if (hasDigitsBelowAMillisecond(stored)) {
      return refuseJsonValue(
        this.id,
        `a datetime with no digits below a millisecond, which a Date drops: ${JSON.stringify(value.value)} has them`,
        value.value,
      );
    }
    return new Date(`${stored}Z`);
  }
  toDataTypeValue(input: Date): DataTypeValue {
    return this.dataTypeValueOf(input.toISOString().replace('Z', ''));
  }
}

type DatetimeParams = typeof mysqlDatetimeParams.infer;

export class MysqlDatetimeDescriptor extends MysqlCodecDescriptor<DatetimeParams> {
  override readonly dataType = mysqlDatetime.id;
  override readonly codecId = MYSQL_DATETIME_CODEC_ID;
  override readonly traits = ['equality', 'order'] as const;
  override readonly paramsSchema = mysqlDatetimeParams;
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return identityJsonProjection(expression);
  }
  override factory(params: DatetimeParams): (ctx: CodecInstanceContext) => MysqlDatetimeCodec {
    return () => new MysqlDatetimeCodec(this, mysqlDatetime, params);
  }
}

export const mysqlDatetimeDescriptor = new MysqlDatetimeDescriptor();

/** A native MySQL enum column, whose value is the member's text. */
export class MysqlEnumCodec extends SyncCodecImpl<
  typeof MYSQL_ENUM_CODEC_ID,
  readonly ['equality', 'order', 'textual'],
  string,
  string
> {
  toWireSync(value: string, _ctx: CodecCallContext): string {
    return value;
  }
  fromWireSync(wire: string, _ctx: CodecCallContext): string {
    return wire;
  }
  fromDataTypeValue(value: DataTypeValue<string>): string {
    return value.value;
  }
  toDataTypeValue(input: string): DataTypeValue {
    return this.dataTypeValueOf(input);
  }
}

type EnumParams = typeof mysqlEnumParams.infer;

export class MysqlEnumDescriptor extends MysqlCodecDescriptor<EnumParams> {
  override readonly dataType = mysqlEnum.id;
  override readonly codecId = MYSQL_ENUM_CODEC_ID;
  override readonly traits = ['equality', 'order', 'textual'] as const;
  override readonly paramsSchema = mysqlEnumParams;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return renderTsLiteral(value);
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return identityJsonProjection(expression);
  }
  override factory(params: EnumParams): (ctx: CodecInstanceContext) => MysqlEnumCodec {
    return () => new MysqlEnumCodec(this, mysqlEnum, params);
  }
}

export const mysqlEnumDescriptor = new MysqlEnumDescriptor();

/** Every codec descriptor this target ships. */
export const codecDescriptors = [
  mysqlSqlCharDescriptor,
  mysqlSqlVarcharDescriptor,
  mysqlSqlRawDescriptor,
  mysqlTextDescriptor,
  mysqlIntDescriptor,
  mysqlBigintDescriptor,
  mysqlBigintNumberDescriptor,
  mysqlDoubleDescriptor,
  mysqlDecimalDescriptor,
  mysqlDecimalBigNumberDescriptor,
  mysqlBooleanDescriptor,
  mysqlLongblobDescriptor,
  mysqlJsonDescriptor,
  mysqlDatetimeDescriptor,
  mysqlDatetimeTemporalDescriptor,
  mysqlDatetimeStringDescriptor,
  mysqlTimestampDateDescriptor,
  mysqlTimestampTemporalDescriptor,
  mysqlTimestampStringDescriptor,
  mysqlDateStringDescriptor,
  mysqlDateTemporalDescriptor,
  mysqlTimeStringDescriptor,
  mysqlTimeTemporalDescriptor,
  mysqlDurationStringDescriptor,
  mysqlEnumDescriptor,
] as const;
