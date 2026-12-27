import { ArgType, ColumnType, ColumnTypeEnum, IsolationLevel } from '@prisma/driver-adapter-utils'
import { getTypeParser } from 'pg-types'
import { parse as parseArray } from 'postgres-array'

/**
 * Converts Prisma ORM isolation level to PostgreSQL SQL syntax.
 */
export function isolationLevelToSql(level: IsolationLevel): string {
  switch (level) {
    case 'READ UNCOMMITTED':
      return 'READ UNCOMMITTED'
    case 'READ COMMITTED':
      return 'READ COMMITTED'
    case 'REPEATABLE READ':
      return 'REPEATABLE READ'
    case 'SERIALIZABLE':
      return 'SERIALIZABLE'
    case 'SNAPSHOT':
      // PostgreSQL doesn't have SNAPSHOT, use REPEATABLE READ as closest match
      return 'REPEATABLE READ'
    default:
      throw new Error(`Unknown isolation level: ${level}`)
  }
}

/**
 * Converts Prisma ORM query parameters to PPG client-compatible values.
 *
 * @param args - The Prisma ORM argument values to convert.
 * @param argTypes - The Prisma ORM argument types.
 * @returns The equivalent PPG client parameter values.
 */
export function convertArgs(args: Array<unknown>, argTypes: Array<ArgType>): Array<unknown> {
  return args.map((arg, index) => {
    const argType = argTypes[index]

    // Handle null
    if (arg === null || arg === undefined) {
      return null
    }

    // The PPG client sends every parameter as text, so a list has to go out as an array literal.
    if (Array.isArray(arg) && argType.arity === 'list') {
      return toArrayLiteral(arg.map((element) => convertArg(element, argType)))
    }

    return convertArg(arg, argType)
  })
}

/**
 * Converts a single scalar value, or one element of a list, to a PPG client-compatible value.
 */
function convertArg(arg: unknown, argType: ArgType): unknown {
  if (arg === null || arg === undefined) {
    return null
  }

  const scalarType = argType.scalarType
  switch (scalarType) {
    case 'int':
    case 'bigint':
    case 'float':
    case 'decimal':
    case 'string':
    case 'enum':
    case 'boolean':
      return String(arg)

    case 'datetime':
      // PostgreSQL expects ISO 8601 format
      if (arg instanceof Date) {
        return arg.toISOString()
      }
      return arg

    case 'json':
      return typeof arg === 'string' ? arg : JSON.stringify(arg)

    case 'bytes':
      // Convert Uint8Array/Buffer to hex string for PostgreSQL bytea
      if (arg instanceof Uint8Array) {
        return `\\x${Array.from(arg)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')}`
      }
      return arg

    case 'uuid':
      return String(arg)

    case 'unknown':
    default:
      // Default: pass through as-is
      return arg
  }
}

/**
 * Serializes converted elements as a PostgreSQL array literal, e.g. `{"a","b c",NULL}`.
 * Every element is quoted, so commas, braces and spaces inside a value survive.
 */
function toArrayLiteral(elements: Array<unknown>): string {
  const items = elements.map((element) => {
    if (element === null) return 'NULL'
    const text = typeof element === 'string' ? element : String(element)
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  })
  return `{${items.join(',')}}`
}

export const ScalarColumnType = {
  BOOL: 16,
  BYTEA: 17,
  CHAR: 18,
  NAME: 19,
  INT8: 20,
  INT2: 21,
  INT4: 23,
  REGPROC: 24,
  TEXT: 25,
  OID: 26,
  TID: 27,
  XID: 28,
  CID: 29,
  JSON: 114,
  XML: 142,
  PG_NODE_TREE: 194,
  SMGR: 210,
  PATH: 602,
  POLYGON: 604,
  CIDR: 650,
  FLOAT4: 700,
  FLOAT8: 701,
  ABSTIME: 702,
  RELTIME: 703,
  TINTERVAL: 704,
  CIRCLE: 718,
  MACADDR8: 774,
  MONEY: 790,
  MACADDR: 829,
  INET: 869,
  ACLITEM: 1033,
  BPCHAR: 1042,
  VARCHAR: 1043,
  DATE: 1082,
  TIME: 1083,
  TIMESTAMP: 1114,
  TIMESTAMPTZ: 1184,
  INTERVAL: 1186,
  TIMETZ: 1266,
  BIT: 1560,
  VARBIT: 1562,
  NUMERIC: 1700,
  REFCURSOR: 1790,
  REGPROCEDURE: 2202,
  REGOPER: 2203,
  REGOPERATOR: 2204,
  REGCLASS: 2205,
  REGTYPE: 2206,
  UUID: 2950,
  TXID_SNAPSHOT: 2970,
  PG_LSN: 3220,
  PG_NDISTINCT: 3361,
  PG_DEPENDENCIES: 3402,
  TSVECTOR: 3614,
  TSQUERY: 3615,
  GTSVECTOR: 3642,
  REGCONFIG: 3734,
  REGDICTIONARY: 3769,
  JSONB: 3802,
  REGNAMESPACE: 4089,
  REGROLE: 4096,
} as const

/**
 * PostgreSQL array column types (not defined in ScalarColumnType).
 *
 * See the semantics of each of this code in:
 *   https://github.com/postgres/postgres/blob/master/src/include/catalog/pg_type.dat
 */
export const ArrayColumnType = {
  BIT_ARRAY: 1561,
  BOOL_ARRAY: 1000,
  BYTEA_ARRAY: 1001,
  BPCHAR_ARRAY: 1014,
  CHAR_ARRAY: 1002,
  CIDR_ARRAY: 651,
  DATE_ARRAY: 1182,
  FLOAT4_ARRAY: 1021,
  FLOAT8_ARRAY: 1022,
  INET_ARRAY: 1041,
  INT2_ARRAY: 1005,
  INT4_ARRAY: 1007,
  INT8_ARRAY: 1016,
  JSONB_ARRAY: 3807,
  JSON_ARRAY: 199,
  MONEY_ARRAY: 791,
  NAME_ARRAY: 1003,
  NUMERIC_ARRAY: 1231,
  OID_ARRAY: 1028,
  TEXT_ARRAY: 1009,
  TIMESTAMP_ARRAY: 1115,
  TIMESTAMPTZ_ARRAY: 1185,
  TIMETZ_ARRAY: 1270,
  TIME_ARRAY: 1183,
  UUID_ARRAY: 2951,
  VARBIT_ARRAY: 1563,
  VARCHAR_ARRAY: 1015,
  XML_ARRAY: 143,
} as const

export function fieldToColumnType(fieldTypeId: number): ColumnType {
  switch (fieldTypeId) {
    case ScalarColumnType.INT2:
    case ScalarColumnType.INT4:
      return ColumnTypeEnum.Int32
    case ScalarColumnType.INT8:
      return ColumnTypeEnum.Int64
    case ScalarColumnType.FLOAT4:
      return ColumnTypeEnum.Float
    case ScalarColumnType.FLOAT8:
      return ColumnTypeEnum.Double
    case ScalarColumnType.BOOL:
      return ColumnTypeEnum.Boolean
    case ScalarColumnType.DATE:
      return ColumnTypeEnum.Date
    case ScalarColumnType.TIME:
    case ScalarColumnType.TIMETZ:
      return ColumnTypeEnum.Time
    case ScalarColumnType.TIMESTAMP:
    case ScalarColumnType.TIMESTAMPTZ:
      return ColumnTypeEnum.DateTime
    case ScalarColumnType.NUMERIC:
    case ScalarColumnType.MONEY:
      return ColumnTypeEnum.Numeric
    case ScalarColumnType.JSON:
    case ScalarColumnType.JSONB:
      return ColumnTypeEnum.Json
    case ScalarColumnType.UUID:
      return ColumnTypeEnum.Uuid
    case ScalarColumnType.OID:
      return ColumnTypeEnum.Int64
    case ScalarColumnType.CHAR:
      return ColumnTypeEnum.Character
    case ScalarColumnType.BPCHAR:
    case ScalarColumnType.TEXT:
    case ScalarColumnType.VARCHAR:
    case ScalarColumnType.BIT:
    case ScalarColumnType.VARBIT:
    case ScalarColumnType.INET:
    case ScalarColumnType.CIDR:
    case ScalarColumnType.XML:
    case ScalarColumnType.NAME:
      return ColumnTypeEnum.Text
    case ScalarColumnType.BYTEA:
      return ColumnTypeEnum.Bytes
    case ArrayColumnType.INT2_ARRAY:
    case ArrayColumnType.INT4_ARRAY:
      return ColumnTypeEnum.Int32Array
    case ArrayColumnType.FLOAT4_ARRAY:
      return ColumnTypeEnum.FloatArray
    case ArrayColumnType.FLOAT8_ARRAY:
      return ColumnTypeEnum.DoubleArray
    case ArrayColumnType.NUMERIC_ARRAY:
    case ArrayColumnType.MONEY_ARRAY:
      return ColumnTypeEnum.NumericArray
    case ArrayColumnType.BOOL_ARRAY:
      return ColumnTypeEnum.BooleanArray
    case ArrayColumnType.CHAR_ARRAY:
      return ColumnTypeEnum.CharacterArray
    case ArrayColumnType.BPCHAR_ARRAY:
    case ArrayColumnType.TEXT_ARRAY:
    case ArrayColumnType.VARCHAR_ARRAY:
    case ArrayColumnType.VARBIT_ARRAY:
    case ArrayColumnType.BIT_ARRAY:
    case ArrayColumnType.INET_ARRAY:
    case ArrayColumnType.CIDR_ARRAY:
    case ArrayColumnType.XML_ARRAY:
    case ArrayColumnType.NAME_ARRAY:
      return ColumnTypeEnum.TextArray
    case ArrayColumnType.DATE_ARRAY:
      return ColumnTypeEnum.DateArray
    case ArrayColumnType.TIME_ARRAY:
    case ArrayColumnType.TIMETZ_ARRAY:
      return ColumnTypeEnum.TimeArray
    case ArrayColumnType.TIMESTAMP_ARRAY:
    case ArrayColumnType.TIMESTAMPTZ_ARRAY:
      return ColumnTypeEnum.DateTimeArray
    case ArrayColumnType.JSON_ARRAY:
    case ArrayColumnType.JSONB_ARRAY:
      return ColumnTypeEnum.JsonArray
    case ArrayColumnType.BYTEA_ARRAY:
      return ColumnTypeEnum.BytesArray
    case ArrayColumnType.UUID_ARRAY:
      return ColumnTypeEnum.UuidArray
    case ArrayColumnType.INT8_ARRAY:
    case ArrayColumnType.OID_ARRAY:
      return ColumnTypeEnum.Int64Array
    default:
      // Postgres custom types (types that come from extensions and user's enums).
      // We don't use `ColumnTypeEnum.Enum` for enums here and defer the decision to
      // the serializer in QE because it has access to the query schema, while on
      // this level we would have to query the catalog to introspect the type.
      if (fieldTypeId >= 10_000) {
        return ColumnTypeEnum.Text
      }
      throw new UnsupportedNativeDataType(fieldTypeId)
  }
}

export class UnsupportedNativeDataType extends Error {
  constructor(code: number) {
    super(`Unsupported column type id ${code}`)
  }
}

export const builtinParsers = Object.entries({
  [ScalarColumnType.BOOL]: normalize_bool,
  [ScalarColumnType.NUMERIC]: normalize_numeric,
  [ArrayColumnType.NUMERIC_ARRAY]: normalize_array(normalize_numeric),
  [ScalarColumnType.TIME]: normalize_time,
  [ArrayColumnType.TIME_ARRAY]: normalize_array(normalize_time),
  [ScalarColumnType.TIMETZ]: normalize_timez,
  [ArrayColumnType.TIMETZ_ARRAY]: normalize_array(normalize_timez),
  [ScalarColumnType.DATE]: normalize_date,
  [ArrayColumnType.DATE_ARRAY]: normalize_array(normalize_date),
  [ScalarColumnType.TIMESTAMP]: normalize_timestamp,
  [ArrayColumnType.TIMESTAMP_ARRAY]: normalize_array(normalize_timestamp),
  [ScalarColumnType.TIMESTAMPTZ]: normalize_timestamptz,
  [ArrayColumnType.TIMESTAMPTZ_ARRAY]: normalize_array(normalize_timestamptz),
  [ScalarColumnType.MONEY]: normalize_money,
  [ArrayColumnType.MONEY_ARRAY]: normalize_array(normalize_money),
  [ScalarColumnType.JSON]: toJson,
  [ArrayColumnType.JSON_ARRAY]: normalize_array(toJson),
  [ScalarColumnType.JSONB]: toJson,
  [ArrayColumnType.JSONB_ARRAY]: normalize_array(toJson),
  [ScalarColumnType.BYTEA]: convertBytes,
  [ArrayColumnType.BYTEA_ARRAY]: normalizeByteaArray,
  [ArrayColumnType.BIT_ARRAY]: normalize_array(normalizeBit),
  [ArrayColumnType.VARBIT_ARRAY]: normalize_array(normalizeBit),
  [ArrayColumnType.XML_ARRAY]: normalize_array(normalize_xml),
  // The PPG client returns every array it has no parser for as the raw literal (`{a,b}`),
  // so each array type that `fieldToColumnType` reports needs one here.
  [ArrayColumnType.BOOL_ARRAY]: normalize_array(normalize_bool),
  [ArrayColumnType.INT2_ARRAY]: normalize_array(identity),
  [ArrayColumnType.INT4_ARRAY]: normalize_array(identity),
  [ArrayColumnType.INT8_ARRAY]: normalize_array(identity),
  [ArrayColumnType.OID_ARRAY]: normalize_array(identity),
  [ArrayColumnType.FLOAT4_ARRAY]: normalize_array(identity),
  [ArrayColumnType.FLOAT8_ARRAY]: normalize_array(identity),
  [ArrayColumnType.TEXT_ARRAY]: normalize_array(identity),
  [ArrayColumnType.VARCHAR_ARRAY]: normalize_array(identity),
  [ArrayColumnType.BPCHAR_ARRAY]: normalize_array(identity),
  [ArrayColumnType.CHAR_ARRAY]: normalize_array(identity),
  [ArrayColumnType.NAME_ARRAY]: normalize_array(identity),
  [ArrayColumnType.UUID_ARRAY]: normalize_array(identity),
  [ArrayColumnType.INET_ARRAY]: normalize_array(identity),
  [ArrayColumnType.CIDR_ARRAY]: normalize_array(identity),
}).map(([k, v]) => ({
  oid: Number(k),
  parse: v,
}))

/**
 * Element normalizer for array types whose elements the data mapper already accepts as strings.
 */
function identity(x: string): string {
  return x
}

function normalize_bool(x: string | null) {
  return x === null ? null : x === 'f' ? 'false' : 'true'
}

function normalize_array(
  element_normalizer: (x: string) => string | null,
): (str: string | null) => (string | null)[] | null {
  return (str) => {
    if (str === null) return null
    return parseArray(str, element_normalizer)
  }
}

/****************************/
/* Time-related data-types  */
/****************************/

function normalize_numeric(numeric: string): string {
  return numeric
}

/****************************/
/* Time-related data-types  */
/****************************/

function expandYear(value: string): string {
  return value.replace(/^(\d{5,})(?=-)/, (_, year: string) => `+${year.padStart(6, '0')}`)
}

/*
 * DATE, DATE_ARRAY - converts value (or value elements) to a string in the format YYYY-MM-DD
 */

function normalize_date(date: string | null): string | null {
  if (date === null) return null
  return expandYear(date)
}

/*
 * TIMESTAMP, TIMESTAMP_ARRAY - converts value (or value elements) to a string in the rfc3339 format
 * ex: 1996-12-19T16:39:57-08:00
 */

function normalize_timestamp(time: string | null): string | null {
  if (time === null) return null
  return expandYear(`${time.replace(' ', 'T')}+00:00`)
}

function normalize_timestamptz(time: string | null): string | null {
  if (time === null) return null
  return expandYear(time.replace(' ', 'T').replace(/[+-]\d{2}(:\d{2})?$/, '+00:00'))
}

/*
 * TIME, TIMETZ, TIME_ARRAY - converts value (or value elements) to a string in the format HH:mm:ss.f
 */

function normalize_time(time: string): string {
  return time
}

function normalize_timez(time: string | null): string | null {
  if (time === null) return null
  // Postgres sends TIMETZ as HH:MM:SS[.ffffff]±HH[:MM[:SS]]. Prisma surfaces it as a UTC time of day,
  // so the offset has to be applied, not just dropped.
  const match = time.match(/^(\d{2}):(\d{2}):(\d{2})(\.\d+)?([+-])(\d{2})(?::(\d{2}))?(?::(\d{2}))?$/)
  if (!match) return time
  const [, h, m, s, fraction = '', sign, oh, om = '0', os = '0'] = match
  const offset = (sign === '+' ? 1 : -1) * (Number(oh) * 3600 + Number(om) * 60 + Number(os))
  if (offset === 0) return `${h}:${m}:${s}${fraction}`
  const seconds = (((Number(h) * 3600 + Number(m) * 60 + Number(s) - offset) % 86400) + 86400) % 86400
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}${fraction}`
}

/******************/
/* Money handling */
/******************/

const SUPPORTED_MONEY_FORMAT = /^(?:(-)[\p{L}\p{Sc}]+|[\p{L}\p{Sc}]+(-)?)(\d{1,3}(?:,\d{3})*)(\.(?!\d{3}$)\d+)?$/u

function normalize_money(money: string | null): string | null {
  if (money === null) return null
  // Postgres formats money using `lc_monetary`: `$1,234.50` by default, `£1,234.50`, `¥500` or `HK$-120.00` elsewhere.
  // Anything else is refused rather than misread: other separators (`1.234,50 €`), a space after the symbol
  // (`CHF 15.00`), a sign that is not "-" (`−$5.00`, `($5.00)`), and a three-digit fraction, because `$1.234` could be
  // 1234 in a locale with a "." thousands separator and no decimals. `,` is assumed to separate thousands.
  const match = SUPPORTED_MONEY_FORMAT.exec(money)
  if (match === null) {
    throw new Error(
      `Unsupported money format "${money}": expected a currency symbol directly followed by an amount with "," thousands separators and a "." decimal point, such as -£1,234.50`,
    )
  }
  const [, signBeforeSymbol = '', signAfterSymbol = '', integer, fraction = ''] = match
  return `${signBeforeSymbol}${signAfterSymbol}${integer.replaceAll(',', '')}${fraction}`
}

/******************/
/* XML handling */
/******************/
function normalize_xml(xml: string): string {
  return xml
}

/*****************/
/* JSON handling */
/*****************/

/**
 * We hand off JSON handling entirely to engines, so we keep it
 * stringified here. This function needs to exist as otherwise
 * the default type parser attempts to deserialise it.
 */
function toJson(json: string): string {
  return json
}

/************************/
/* Binary data handling */
/************************/

/*
 * BYTEA - arbitrary raw binary strings
 * the PPG client uses base64 in this case. We do not convert the array of bytea, though (see below)
 */
function parsePgBytes(x: string): Buffer {
  return Buffer.from(x, 'base64')
}

const builtInByteParser = getTypeParser(ScalarColumnType.BYTEA) as (_: string) => Buffer
/*
 * BYTEA_ARRAY - arrays of arbitrary raw binary strings
 */
function normalizeByteaArray(x: string | null): (Buffer | null)[] | null {
  if (x === null) return null
  return parseArray(x).map((elem) => (elem === null ? null : builtInByteParser(elem)))
}

function convertBytes(serializedBytes: string | null): Buffer | null {
  if (serializedBytes === null) return null
  return parsePgBytes(serializedBytes)
}

/* BIT_ARRAY, VARBIT_ARRAY */

function normalizeBit(bit: string): string {
  return bit
}
