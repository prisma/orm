/**
 * The data types this target owns: the MySQL integer, decimal, floating-point, character, date and time types, a duration stored as varchar, and a native `enum('A','B')` column type whose name is the text MySQL's catalog prints for it.
 *
 * ADR 254.
 */

import type { JsonValue } from '@internal/contract/types';
import {
  asFloat,
  asNumeralText,
  type Cast,
  castUnchanged,
  type DataType,
  type DataTypeId,
  type DataTypeParamKeysOf,
  type DataTypeParams,
  type DataTypeReader,
  type DataTypeSpelling,
  dateTimeStoredText,
  decimalTextEqualityKey,
  INT32_RANGE,
  INT64_RANGE,
  readJsonBoolean,
  readJsonInteger,
  readJsonIntegerText,
  readJsonMatching,
  readJsonString,
  refuseJsonValue,
  refuseWrongShape,
} from '@internal/framework-components/codec';
import { sqlDataType, sqlRawDataType } from '@internal/sql-contract/data-type';
import { isDecimalText, printedDecimalText } from '@internal/type-implementations/decimal';
import { ISO_DURATION_AS_WRITTEN } from '@internal/type-implementations/duration';
import { ifDefined } from '@internal/utils/defined';
import { structuredError } from '@internal/utils/structured-error';
import { type as arktype } from 'arktype';
import { mysqlError } from './errors';
import { quoteLiteral } from './sql-utils';

function integerParam(params: DataTypeParams, name: string): number | undefined {
  const value = params[name];
  return typeof value === 'number' ? value : undefined;
}

/** Text of at most `length` characters, counted as code points, as MySQL counts characters. */
function readTextOfLength(owner: string, json: JsonValue, length: number | undefined): JsonValue {
  const text = readJsonString(owner, json);
  if (length !== undefined && [...text].length > length) {
    return refuseJsonValue(
      owner,
      `a string of at most ${length} ${length === 1 ? 'character' : 'characters'}`,
      json,
    );
  }
  return json;
}

export const mysqlText = sqlDataType('mysql/text', {
  texts: [{ text: 'text', written: true, catalog: true }],
  read: (json) => readJsonString('mysql/text', json),
  casts: {},
});

const fromText: Readonly<Record<string, Cast>> = { [mysqlText.id]: castUnchanged };

/** A signed 32-bit integer, stored as a JSON number. */
export const mysqlInt = sqlDataType('mysql/int', {
  texts: [{ text: 'int', written: true, catalog: true }, { text: 'integer' }],
  read: (json) => readJsonInteger('mysql/int', json, INT32_RANGE),
  casts: {},
});

/** A signed 64-bit integer, stored as digit text so that no digit is lost. */
export const mysqlBigint = sqlDataType('mysql/bigint', {
  texts: [{ text: 'bigint', written: true, catalog: true }],
  read: (json) => {
    readJsonIntegerText('mysql/bigint', json, INT64_RANGE);
    return json;
  },
  casts: { [mysqlInt.id]: asNumeralText },
});

/** The widest `decimal` both servers hold: 65 digits, 30 of them after the point. MariaDB allows 38 after the point; MySQL allows 30. */
export const MYSQL_WIDEST_DECIMAL = { precision: 65, scale: 30 } as const;

/** The `decimal(10,0)` both servers make of a `decimal` written without a precision. */
const BARE_DECIMAL = { precision: 10, scale: 0 } as const;

/** The precision and scale of `decimal`: at most 65 digits, at most 30 of them after the point. */
export const mysqlDecimalParams = arktype({
  '+': 'reject',
  'precision?': 'number.integer >= 1 & number.integer <= 65',
  'scale?': 'number.integer >= 0 & number.integer <= 30',
}).narrow((params, ctx) => {
  if (params.scale === undefined) return true;
  if (params.precision === undefined) {
    return ctx.reject({ path: ['scale'], message: 'scale requires a precision' });
  }
  if (params.scale <= params.precision) return true;
  const unwrittenScale =
    params.scale === MYSQL_WIDEST_DECIMAL.scale
      ? ` A scale left unwritten can default to ${MYSQL_WIDEST_DECIMAL.scale}.`
      : '';
  return ctx.reject({
    path: ['scale'],
    message: `scale must be at most the precision: a scale of ${params.scale} is more than a precision of ${params.precision}. Write a scale of at most ${params.precision}, such as ${Math.min(2, params.precision)}, or a precision of at least ${params.scale}.${unwrittenScale}`,
  });
});

const mysqlDecimalParamKeys = {
  precision: 'optional',
  scale: 'optional',
} as const satisfies DataTypeParamKeysOf<typeof mysqlDecimalParams.infer>;

type DecimalParams = typeof mysqlDecimalParams.infer;

/** The digits before and after the point of decimal text, without leading zeros or trailing zeros after the point. */
export function decimalTextDigits(text: string): {
  readonly integer: number;
  readonly fraction: number;
} {
  const [whole = '', fraction = ''] = text.replace(/^-/, '').split('.');
  const significantWhole = whole.replace(/^0+/, '');
  return { integer: significantWhole.length, fraction: fraction.replace(/0+$/, '').length };
}

/** The precision and scale of a column written with `params`, as the server makes it when the contract is built: a `decimal` without a precision is `decimal(10,0)`, and a precision written alone has a scale of 0. Code that reads a codec reference uses `mysqlDecimalColumnOfReference`. */
export function mysqlDecimalColumnAsCreated(params: DataTypeParams): {
  readonly precision: number;
  readonly scale: number;
} {
  const precision = integerParam(params, 'precision');
  if (precision === undefined) return BARE_DECIMAL;
  return { precision, scale: integerParam(params, 'scale') ?? 0 };
}

/** The precision and scale of the column a decimal codec reference's `params` name, or `undefined` when they have no precision: a reference without a precision, such as a raw or prepared parameter's, belongs to no column. */
export function mysqlDecimalColumnOfReference(
  params: DataTypeParams,
): { readonly precision: number; readonly scale: number } | undefined {
  return params['precision'] === undefined ? undefined : mysqlDecimalColumnAsCreated(params);
}

function counted(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/** What a `decimal(precision, scale)` column holds, in digits before and after the point. */
export function decimalColumnHolds(column: {
  readonly precision: number;
  readonly scale: number;
}): string {
  const integer = column.precision - column.scale;
  if (column.scale === 0) return `a whole number of at most ${counted(integer, 'digit')}`;
  const before = integer === 0 ? 'no digits' : `at most ${counted(integer, 'digit')}`;
  return `${before} before the point and ${column.scale} after it`;
}

/** `text`, which is decimal text, when a `decimal(precision, scale)` column holds it without rounding; otherwise refuses it, saying what the column holds and what to change. */
export function decimalTextInColumn(
  text: string,
  column: { readonly precision: number; readonly scale: number },
): string {
  const digits = decimalTextDigits(text);
  const integer = column.precision - column.scale;
  if (digits.integer <= integer && digits.fraction <= column.scale) return text;
  const change =
    digits.fraction > column.scale
      ? `${text} has ${counted(digits.fraction, 'digit')} after the point: round it to ${column.scale === 0 ? 'a whole number' : `at most ${counted(column.scale, 'digit')} after the point`}`
      : `${text} has ${counted(digits.integer, 'digit')} before the point: keep it ${integer === 0 ? 'between -1 and 1' : `to at most ${counted(integer, 'digit')} before the point`}, or widen the column`;
  return refuseJsonValue(
    'mysql/decimal',
    `a number a decimal(${column.precision},${column.scale}) column holds without rounding: ${decimalColumnHolds(column)}. ${change}.`,
    text,
  );
}

/**
 * Reads decimal text under a column's `precision` and `scale`. Parameters without a precision are those of no column, so they hold any decimal: a written value is read first under no parameters, and then again under its column's. A column written without a precision is given the `decimal(10,0)` the server makes when the contract is built; until then its codec checks a default against that column.
 */
const readDecimal: DataTypeReader = (json, params) => {
  if (typeof json !== 'string' || !isDecimalText(json)) {
    return refuseJsonValue('mysql/decimal', 'decimal text, as in "12.50"', json);
  }
  const column = mysqlDecimalColumnOfReference(params);
  return column === undefined ? json : decimalTextInColumn(json, column);
};

/** A value of `decimal(precision, scale)` is written as MySQL and MariaDB print it: no leading zeros, no minus sign on zero, and exactly `scale` digits after the point. */
const spellDecimal: DataTypeSpelling = (json, params) => {
  if (typeof json !== 'string') return json;
  const printed = printedDecimalText(json);
  const column = mysqlDecimalColumnOfReference(params);
  if (column === undefined) return printed;
  const [whole = '', fraction = ''] = printed.split('.');
  const scaled =
    column.scale === 0
      ? whole
      : `${whole}.${fraction.slice(0, column.scale).padEnd(column.scale, '0')}`;
  return printedDecimalText(scaled);
};

/** Decimal text as `mysql/decimal` stores it. Throws `CONTRACT.CAST_REFUSED` for text that is not a decimal. */
export function mysqlDecimalText(text: string): string {
  if (isDecimalText(text)) return printedDecimalText(text);
  throw structuredError(
    'CONTRACT.CAST_REFUSED',
    `"${text}" is not a decimal number. Write decimal text, as in "12.50".`,
    {
      why: 'A Decimal field holds an exact decimal number, written as an optional minus sign, digits, and an optional point and digits after it.',
      nextActions: [
        { kind: 'user-choice', label: 'Write the value as decimal text, as in "12.50" or "-3".' },
      ],
    },
  );
}

/**
 * An exact decimal number, stored as its decimal text so that no digit is lost. A column holds at most `precision` digits, `scale` of them after the point; MySQL and MariaDB print every value with `scale` digits after the point, so `1.5` in a `decimal(10,2)` reads `1.50`, and the two are one value.
 */
export const mysqlDecimal = sqlDataType('mysql/decimal', {
  params: mysqlDecimalParams,
  paramKeys: mysqlDecimalParamKeys,
  texts: [
    { text: 'decimal', written: true },
    { text: 'decimal({precision})', written: true },
    { text: 'decimal({precision},{scale})', written: true, catalog: true },
  ],
  read: readDecimal,
  spell: spellDecimal,
  equalityKey: decimalTextEqualityKey,
  normalize: (params: DecimalParams): DecimalParams => mysqlDecimalColumnAsCreated(params),
  casts: {
    [mysqlText.id]: (value) =>
      typeof value === 'string' ? mysqlDecimalText(value) : refuseWrongShape(value, 'text'),
    [mysqlInt.id]: asNumeralText,
    [mysqlBigint.id]: castUnchanged,
  },
});

/** A finite IEEE 754 double, stored as a JSON number: MySQL and MariaDB hold no NaN or infinity. */
export const mysqlDouble = sqlDataType('mysql/double', {
  texts: [{ text: 'double', written: true, catalog: true }],
  read: (json) =>
    typeof json === 'number' && Number.isFinite(json)
      ? json
      : refuseJsonValue('mysql/double', 'a finite number', json),
  casts: {
    [mysqlInt.id]: asFloat,
    [mysqlBigint.id]: asFloat,
    [mysqlDecimal.id]: asFloat,
  },
});

/** A boolean, stored as `tinyint(1)` holding 0 or 1, which is what MySQL's own `BOOL`, `TRUE` and `FALSE` are. It claims `tinyint(1)` only, so other `tinyint` widths stay free for an integer type. */
export const mysqlBoolean = sqlDataType('mysql/boolean', {
  texts: [{ text: 'tinyint(1)', written: true, catalog: true }],
  read: (json) => readJsonBoolean('mysql/boolean', json),
  casts: {},
});

const UPPERCASE_HEX = /^(?:[0-9A-F]{2})*$/;
const HEX_TEXT = /^(?:[0-9A-Fa-f]{2})*$/;

/** Bytes, stored as their upper-case hexadecimal text. */
export const mysqlLongblob = sqlDataType('mysql/longblob', {
  texts: [{ text: 'longblob', written: true, catalog: true }],
  read: (json) =>
    readJsonMatching('mysql/longblob', json, UPPERCASE_HEX, 'upper-case hexadecimal text'),
  casts: {},
});

/** The upper-case hex `mysql/longblob` stores for the hex text a `longblob` tag holds, `68656c6c6f`. Throws `CONTRACT.CAST_REFUSED` for text that is not hex. */
export function mysqlLongblobFromHexText(text: string): string {
  if (HEX_TEXT.test(text)) return text.toUpperCase();
  throw structuredError(
    'CONTRACT.CAST_REFUSED',
    `"${text}" is not hex text: write two hexadecimal digits for each byte, as in longblob\`68656c6c6f\`.`,
    {
      why: 'A Bytes value is written as hex text, two hexadecimal digits for each byte.',
      nextActions: [
        { kind: 'user-choice', label: 'Write the bytes as hex text, as in longblob`68656c6c6f`.' },
      ],
    },
  );
}

/** A JSON document, stored as the document itself. MariaDB names the column `longtext` with a `json_valid` check; its catalog reader reports that column as `json`. */
export const mysqlJson = sqlDataType('mysql/json', {
  texts: [{ text: 'json', written: true, catalog: true }],
  read: (json) => json,
  casts: {},
});

/** The length of `varchar`, which MySQL requires, up to the largest it accepts. */
export const mysqlVarcharParams = arktype({
  '+': 'reject',
  length: 'number.integer >= 1 & number.integer <= 65535',
});

const mysqlVarcharParamKeys = { length: 'required' } as const satisfies DataTypeParamKeysOf<
  typeof mysqlVarcharParams.infer
>;

export const mysqlVarchar = sqlDataType('mysql/varchar', {
  params: mysqlVarcharParams,
  paramKeys: mysqlVarcharParamKeys,
  texts: [{ text: 'varchar({length})', written: true, catalog: true }],
  read: (json, params) => readTextOfLength('mysql/varchar', json, integerParam(params, 'length')),
  casts: fromText,
});

/** The length of `char`, at most 255; a bare `char` is `char(1)`. */
export const mysqlCharParams = arktype({
  '+': 'reject',
  'length?': 'number.integer >= 1 & number.integer <= 255',
});

const mysqlCharParamKeys = { length: 'optional' } as const satisfies DataTypeParamKeysOf<
  typeof mysqlCharParams.infer
>;

export const mysqlChar = sqlDataType('mysql/char', {
  params: mysqlCharParams,
  paramKeys: mysqlCharParamKeys,
  texts: [
    { text: 'char', written: true },
    { text: 'char({length})', written: true, catalog: true },
  ],
  read: (json, params) => readTextOfLength('mysql/char', json, integerParam(params, 'length') ?? 1),
  normalize: (params) => (params.length === undefined ? { ...params, length: 1 } : params),
  casts: fromText,
});

/** The fractional-second precision of `datetime`, `timestamp` and `time`, 0 to 6; MySQL prints a precision of 0 as the bare type. */
export const mysqlDatetimeParams = arktype({
  '+': 'reject',
  'precision?': 'number.integer >= 0 & number.integer <= 6',
});

const mysqlDatetimeParamKeys = { precision: 'optional' } as const satisfies DataTypeParamKeysOf<
  typeof mysqlDatetimeParams.infer
>;

/** The years MySQL holds in a `datetime` and a `date`. */
export const MYSQL_DATETIME_RANGE = {
  earliest: '1000-01-01T00:00:00',
  latest: '9999-12-31T23:59:59.999999',
} as const;

/** The instants MySQL holds in a `timestamp`, in UTC. */
export const MYSQL_TIMESTAMP_RANGE = {
  earliest: '1970-01-01T00:00:01',
  latest: '2038-01-19T03:14:07.999999',
} as const;

const MYSQL_DATE_RANGE = { earliest: '1000-01-01', latest: '9999-12-31' } as const;

/**
 * The value of `mysql/datetime`: a date and time without a time zone, ISO 8601 text with a `T` and no trailing zeros in the fraction, within MySQL's range. Throws `CONTRACT.CAST_REFUSED` for text that names no such date and time.
 */
export function mysqlDatetimeText(text: string): string {
  return dateTimeStoredText(text, {
    shape: 'dateTime',
    ownerId: 'mysql/datetime',
    range: MYSQL_DATETIME_RANGE,
  });
}

/**
 * The value of `mysql/timestamp`: the UTC date and time of an instant from 1970-01-01T00:00:01 to 2038-01-19T03:14:07.999999, in the form `mysql/datetime` stores. Throws `CONTRACT.CAST_REFUSED` for text that names no such date and time.
 */
export function mysqlTimestampText(text: string): string {
  return dateTimeStoredText(text, {
    shape: 'dateTime',
    ownerId: 'mysql/timestamp',
    range: MYSQL_TIMESTAMP_RANGE,
  });
}

/** The value of `mysql/date`: a calendar date as ISO 8601 text, `2024-02-29`, in the years 1000 to 9999. Throws `CONTRACT.CAST_REFUSED` for other text. */
export function mysqlDateText(text: string): string {
  return dateTimeStoredText(text, {
    shape: 'date',
    ownerId: 'mysql/date',
    range: MYSQL_DATE_RANGE,
  });
}

/**
 * The value of `mysql/time`: a time of day from 00:00:00 to 23:59:59.999999, ISO 8601 text with no trailing zeros in the fraction. MySQL's `time` also holds a negative time and hours past 23, which name no time of day, so they are refused. Throws `CONTRACT.CAST_REFUSED` for other text.
 */
export function mysqlTimeText(text: string): string {
  return dateTimeStoredText(text, { shape: 'time', ownerId: 'mysql/time' });
}

/** The value of `mysql/duration`: an ISO 8601 duration, stored as written. Throws `CONTRACT.CAST_REFUSED` for other text. */
export function mysqlDurationText(text: string): string {
  if (ISO_DURATION_AS_WRITTEN.test(text)) return text;
  throw structuredError(
    'CONTRACT.CAST_REFUSED',
    `mysql/duration cannot read "${text}". Write an ISO 8601 duration, as in "PT1H30M".`,
    {
      why: 'mysql/duration holds an ISO 8601 duration as Temporal.Duration writes it: an optional sign, P, then years, months, weeks and days, then T and hours, minutes and seconds. A sign on each component instead is read too.',
      nextActions: [
        { kind: 'user-choice', label: 'Write the duration in ISO 8601, as in "P1Y2M3DT4H5M6.5S".' },
      ],
    },
  );
}

/** What `stored` writes for `text`, or `undefined` when `stored` refuses it. */
function storedOrUndefined(stored: (text: string) => string, text: string): string | undefined {
  try {
    return stored(text);
  } catch {
    return undefined;
  }
}

function readStored(
  id: string,
  stored: (text: string) => string,
  expected: string,
): DataTypeReader {
  return (json) =>
    typeof json === 'string' && storedOrUndefined(stored, json) !== undefined
      ? json
      : refuseJsonValue(id, expected, json);
}

function spellStored(stored: (text: string) => string): DataTypeSpelling {
  return (json) => (typeof json === 'string' ? (storedOrUndefined(stored, json) ?? json) : json);
}

type PrecisionParams = typeof mysqlDatetimeParams.infer;

const withoutZeroPrecision = ({ precision, ...rest }: PrecisionParams): PrecisionParams =>
  precision === 0 ? rest : { ...rest, ...ifDefined('precision', precision) };

export const mysqlDatetime = sqlDataType('mysql/datetime', {
  params: mysqlDatetimeParams,
  paramKeys: mysqlDatetimeParamKeys,
  texts: [
    { text: 'datetime', written: true, catalog: true },
    { text: 'datetime({precision})', written: true, catalog: true },
  ],
  read: readStored(
    'mysql/datetime',
    mysqlDatetimeText,
    'ISO 8601 date and time text without a UTC offset, as in "2024-01-01T00:00:00"',
  ),
  spell: spellStored(mysqlDatetimeText),
  normalize: withoutZeroPrecision,
  casts: {},
});

/** An instant from 1970 to 2038, which MySQL converts between the session's time zone and UTC; every session runs in UTC. */
export const mysqlTimestamp = sqlDataType('mysql/timestamp', {
  params: mysqlDatetimeParams,
  paramKeys: mysqlDatetimeParamKeys,
  texts: [
    { text: 'timestamp', written: true, catalog: true },
    { text: 'timestamp({precision})', written: true, catalog: true },
  ],
  read: readStored(
    'mysql/timestamp',
    mysqlTimestampText,
    'ISO 8601 date and time text in UTC without a UTC offset, from 1970-01-01T00:00:01 to 2038-01-19T03:14:07.999999',
  ),
  spell: spellStored(mysqlTimestampText),
  normalize: withoutZeroPrecision,
  casts: {},
});

export const mysqlDate = sqlDataType('mysql/date', {
  texts: [{ text: 'date', written: true, catalog: true }],
  read: readStored('mysql/date', mysqlDateText, 'ISO 8601 date text, as in "2024-02-29"'),
  spell: spellStored(mysqlDateText),
  casts: {},
});

export const mysqlTime = sqlDataType('mysql/time', {
  params: mysqlDatetimeParams,
  paramKeys: mysqlDatetimeParamKeys,
  texts: [
    { text: 'time', written: true, catalog: true },
    { text: 'time({precision})', written: true, catalog: true },
  ],
  read: readStored(
    'mysql/time',
    mysqlTimeText,
    'ISO 8601 time of day text from 00:00:00 to 23:59:59.999999, as in "09:30:00"',
  ),
  spell: spellStored(mysqlTimeText),
  normalize: withoutZeroPrecision,
  casts: {},
});

/** The length of the `varchar` a duration column is stored in. A codec reference with none, as a raw parameter writes, reads and writes the same values. */
export const mysqlDurationParams = arktype({
  '+': 'reject',
  'length?': 'number.integer >= 1 & number.integer <= 65535',
});

/** A length of time, stored in a `varchar` column as the ISO 8601 duration it was written as, `PT1H30M`, so that MySQL can index it. MySQL has no interval type, and equal durations can be written differently, `P1D` and `PT24H`, so a duration keeps its spelling. ADR 315. */
export const mysqlDuration = sqlDataType('mysql/duration', {
  storedAs: mysqlVarchar.id,
  read: readStored('mysql/duration', mysqlDurationText, 'an ISO 8601 duration, as in "PT1H30M"'),
  casts: {},
});

/** The members of a native enum column, in the order they are declared. */
export const mysqlEnumParams = arktype({
  '+': 'reject',
  'values?': 'string[]',
});

const mysqlEnumParamKeys = { values: 'optional' } as const satisfies DataTypeParamKeysOf<
  typeof mysqlEnumParams.infer
>;

/** `enum('A','B')`, the text MySQL's catalog prints for the column type, with each member a quoted literal. */
export function renderMysqlEnumType(values: readonly string[] | undefined): string {
  if (values === undefined || values.length === 0) {
    throw mysqlError(
      'CONTRACT.TYPE_PARAMS_INVALID',
      'An enum column type on MySQL or MariaDB needs at least one member.',
      {
        why: 'A native enum column is written with its members, and this column has none.',
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Type the column with a PSL enum or an enumType() that declares its members.',
          },
        ],
        meta: { dataType: 'mysql/enum' },
      },
    );
  }
  return `enum(${values.map(quoteLiteral).join(',')})`;
}

const readEnumMember: DataTypeReader = (json, params) => {
  const member = readJsonString('mysql/enum', json);
  const values = params['values'];
  if (Array.isArray(values) && !values.includes(member)) {
    return refuseJsonValue('mysql/enum', `one of the members ${values.join(', ')}`, json);
  }
  return json;
};

/**
 * A native MySQL enum. Its name is the catalog text `enum('A','B')`, so `db verify` compares the members and their order with what MySQL reports (ADR 273). A column's members are its value set's, written into its parameters by the target's namespace (see `mysql-database.ts`).
 */
export const mysqlEnum = sqlDataType('mysql/enum', {
  params: mysqlEnumParams,
  paramKeys: mysqlEnumParamKeys,
  nameIsCatalogText: true,
  render: ({ values }) => renderMysqlEnumType(values),
  read: readEnumMember,
  casts: fromText,
});

/** Every data type this target registers. */
export const mysqlDataTypes: readonly DataType[] = [
  mysqlText,
  mysqlInt,
  mysqlBigint,
  mysqlDecimal,
  mysqlDouble,
  mysqlBoolean,
  mysqlLongblob,
  mysqlJson,
  mysqlVarchar,
  mysqlChar,
  mysqlDatetime,
  mysqlTimestamp,
  mysqlDate,
  mysqlTime,
  mysqlDuration,
  mysqlEnum,
  sqlRawDataType,
];

/** MySQL's text data types, which a SQL discriminator column may have. */
export const mysqlTextDataTypes: readonly DataTypeId[] = [
  mysqlText.id,
  mysqlVarchar.id,
  mysqlChar.id,
];
