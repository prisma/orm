/**
 * Representative application values for every built-in PostgreSQL codec
 * descriptor, exercised against a real database by the conformance suite.
 *
 * `notYetCanonical` marks a case that fails today: the projection will not
 * execute, or `fromWire` refuses the row's or the projection's value, or reads
 * them to different application values. The suite asserts a marked case still
 * fails and still fails the recorded way, so a case cannot be fixed without
 * updating this file.
 *
 * A case is only as good as the boundary it crosses. A value chosen for being
 * typical is the one least likely to expose a format defect — see the base64
 * line-break cases below, where the small value could not have caught it.
 */

import type { PgInterval } from '@internal/target-postgres/codecs';
import { BigDecimal } from '@internal/type-implementations/big-decimal';
import type { PostgresCodecConformanceCase } from '../../src/index';

/** Spells out an interval's three fields so a case reads as the value it is. */
const interval = (fields: Partial<PgInterval>): PgInterval => ({
  months: 0,
  days: 0,
  micros: 0n,
  ...fields,
});

const bigDecimalsEqual = (roundTripped: unknown, value: unknown): boolean =>
  roundTripped instanceof BigDecimal &&
  value instanceof BigDecimal &&
  roundTripped.toString() === value.toString();

const instantsEqual = (roundTripped: unknown, value: unknown): boolean =>
  roundTripped instanceof Temporal.Instant &&
  value instanceof Temporal.Instant &&
  roundTripped.equals(value);

const datesEqual = (roundTripped: unknown, value: unknown): boolean =>
  roundTripped instanceof Date &&
  value instanceof Date &&
  roundTripped.getTime() === value.getTime();

const plainDateTimesEqual = (roundTripped: unknown, value: unknown): boolean =>
  roundTripped instanceof Temporal.PlainDateTime &&
  value instanceof Temporal.PlainDateTime &&
  roundTripped.equals(value);

const plainDatesEqual = (roundTripped: unknown, value: unknown): boolean =>
  roundTripped instanceof Temporal.PlainDate &&
  value instanceof Temporal.PlainDate &&
  roundTripped.equals(value);

const plainTimesEqual = (roundTripped: unknown, value: unknown): boolean =>
  roundTripped instanceof Temporal.PlainTime &&
  value instanceof Temporal.PlainTime &&
  roundTripped.equals(value);

const ENUM_TYPE = 'codec_conformance_mood';

/**
 * `extra_float_digits` decides how many digits PostgreSQL prints for a float.
 * At its default of 1 (PostgreSQL 12 and later) it prints the shortest decimal
 * that round-trips; at 0 or below it reverts to a fixed count and truncates.
 * The float codecs' canonical form holds at 1 and above, which these sessions
 * pin so the claim does not rest on the server's default being right.
 */
const floatDigitsSession = (digits: 1 | 3): readonly string[] => [
  `SET extra_float_digits = ${digits}`,
];

/**
 * A session whose temporal settings all differ from the defaults. A temporal
 * case that passes under it renders from the stored value alone rather than
 * inheriting whatever the connected session happens to be set to.
 */
const HOSTILE_TEMPORAL_SESSION: readonly string[] = [
  "SET TimeZone = 'Asia/Kolkata'",
  "SET DateStyle = 'German, DMY'",
  "SET IntervalStyle = 'sql_standard'",
];

export const postgresConformanceCases: readonly PostgresCodecConformanceCase[] = [
  { codecId: 'sql/char@1', label: 'single character', value: 'a' },
  { codecId: 'sql/varchar@1', label: 'text', value: 'hello' },
  { codecId: 'sql/int@1', label: 'integer', value: 42 },
  { codecId: 'sql/float@1', label: 'finite float', value: 1.5 },
  { codecId: 'sql/text@1', label: 'text', value: 'hello' },
  { codecId: 'pg/text@1', label: 'text', value: 'hello' },
  {
    codecId: 'pg/enum@1',
    label: 'member value',
    value: 'content',
    typeParams: { typeName: ENUM_TYPE },
    setupSql: [
      `DROP TYPE IF EXISTS "${ENUM_TYPE}"`,
      `CREATE TYPE "${ENUM_TYPE}" AS ENUM ('sad', 'content', 'happy')`,
    ],
  },
  { codecId: 'pg/char@1', label: 'single character', value: 'a' },
  { codecId: 'pg/varchar@1', label: 'text', value: 'hello' },
  { codecId: 'pg/int@1', label: 'integer', value: 42 },
  { codecId: 'pg/float@1', label: 'finite float', value: 1.5 },
  { codecId: 'pg/int4@1', label: 'integer', value: 42 },
  { codecId: 'pg/int2@1', label: 'small integer', value: 7 },
  { codecId: 'pg/int8@1', label: 'largest safe integer', value: 9007199254740991n },
  { codecId: 'pg/int8@1', label: 'integer beyond double precision', value: 9007199254740993n },
  { codecId: 'pg/int8@1', label: 'int8 lower bound', value: -9223372036854775808n },
  { codecId: 'pg/int8@1', label: 'int8 upper bound', value: 9223372036854775807n },
  // The safe-range boundaries are the values a JSON-number canonical form is
  // most likely to mangle, so they are the ones that pin it.
  { codecId: 'pg/int8number@1', label: 'largest safe integer', value: 9007199254740991 },
  { codecId: 'pg/int8number@1', label: 'smallest safe integer', value: -9007199254740991 },
  { codecId: 'pg/int8number@1', label: 'small integer', value: 42 },
  { codecId: 'pg/float4@1', label: 'finite float', value: 1.5 },
  { codecId: 'pg/float8@1', label: 'finite float', value: 1.5 },
  // These values are chosen to discriminate between `extra_float_digits`
  // settings, and a simpler one would pin nothing: 0.1 prints as `0.1` at every
  // setting, so a case built on it cannot tell them apart. Each width needs its
  // own value, because each projection prints a different thing:
  //
  //   float8  prints the shortest float8 decimal, so the value is 1/3 itself
  //   float4  prints the shortest *float4* decimal, so the value is the float64
  //           that decimal reads back as — not `Math.fround(1/3)`, which is a
  //           different number that would not survive the printing
  //
  // At `extra_float_digits = 0` these print 15 and 6 significant digits
  // respectively, and neither round-trips.
  {
    codecId: 'pg/float8@1',
    label: 'full precision at the float-digits floor',
    value: 1 / 3,
    setupSql: floatDigitsSession(1),
  },
  {
    codecId: 'pg/float8@1',
    label: 'full precision above the float-digits floor',
    value: 1 / 3,
    setupSql: floatDigitsSession(3),
  },
  {
    codecId: 'pg/float4@1',
    label: 'full precision at the float-digits floor',
    value: 0.33333334,
    setupSql: floatDigitsSession(1),
  },
  {
    codecId: 'pg/float4@1',
    label: 'full precision above the float-digits floor',
    value: 0.33333334,
    setupSql: floatDigitsSession(3),
  },
  {
    codecId: 'pg/float@1',
    label: 'full precision at the float-digits floor',
    value: 1 / 3,
    setupSql: floatDigitsSession(1),
  },
  {
    codecId: 'pg/float@1',
    label: 'full precision above the float-digits floor',
    value: 1 / 3,
    setupSql: floatDigitsSession(3),
  },
  { codecId: 'pg/numeric@1', label: 'representable decimal', value: '1.5' },
  // NaN and the infinities are numeric values rather than error states, and
  // PostgreSQL emits them into JSON as strings, so they round-trip like any
  // other. Nothing else covered them.
  { codecId: 'pg/numeric@1', label: 'not a number', value: 'NaN' },
  { codecId: 'pg/numeric@1', label: 'positive infinity', value: 'Infinity' },
  { codecId: 'pg/numeric@1', label: 'negative infinity', value: '-Infinity' },
  // Past the 38 digits an IEEE-754 double could stand in for, and past the
  // precision any float coercion would survive.
  {
    codecId: 'pg/numeric@1',
    label: 'a hundred significant digits',
    value: `${'9'.repeat(60)}.${'1'.repeat(40)}`,
  },
  { codecId: 'pg/numeric@1', label: 'integer beyond double precision', value: '9007199254740993' },
  {
    codecId: 'pg/numeric@1',
    label: 'twenty fractional digits',
    value: '1234567890.12345678901234567890',
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'representable decimal',
    value: new BigDecimal('1.5'),
    valueEquality: bigDecimalsEqual,
    projectionEquality: bigDecimalsEqual,
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'not a number',
    value: new BigDecimal('NaN'),
    valueEquality: bigDecimalsEqual,
    projectionEquality: bigDecimalsEqual,
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'positive infinity',
    value: new BigDecimal('Infinity'),
    valueEquality: bigDecimalsEqual,
    projectionEquality: bigDecimalsEqual,
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'negative infinity',
    value: new BigDecimal('-Infinity'),
    valueEquality: bigDecimalsEqual,
    projectionEquality: bigDecimalsEqual,
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'a hundred significant digits',
    value: new BigDecimal(`${'9'.repeat(60)}.${'1'.repeat(40)}`),
    valueEquality: bigDecimalsEqual,
    projectionEquality: bigDecimalsEqual,
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'a value smaller than any double denotes exactly',
    value: new BigDecimal('-0.000000000000000000000000000001'),
    valueEquality: bigDecimalsEqual,
    projectionEquality: bigDecimalsEqual,
  },
  {
    codecId: 'pg/unboundedint@1',
    label: 'integer beyond double precision',
    value: 9007199254740993n,
  },
  { codecId: 'pg/unboundedint@1', label: 'integer past 2^63', value: 18446744073709551617n },
  {
    codecId: 'pg/unboundedint@1',
    label: 'negative integer past 2^63',
    value: -18446744073709551617n,
  },
  { codecId: 'pg/bool@1', label: 'true', value: true },
  { codecId: 'pg/bit@1', label: 'single bit', value: '1' },
  // Values at the limit their type parameters set, which the data type checks. The harness stores a value in a
  // column of the codec's native type without its type parameters, and a bare char or bit holds one character
  // or bit, so type-params.integration.test.ts covers those two.
  {
    codecId: 'sql/varchar@1',
    label: 'text at its declared length',
    value: 'abc',
    typeParams: { length: 3 },
  },
  {
    codecId: 'sql/varchar@1',
    label: 'characters beyond the basic plane at its declared length',
    value: '\u{1F600}\u{1F600}\u{1F600}',
    typeParams: { length: 3 },
  },
  {
    codecId: 'pg/varchar@1',
    label: 'text at its declared length',
    value: 'ab',
    typeParams: { length: 2 },
  },
  {
    codecId: 'pg/varbit@1',
    label: 'bits under their declared length',
    value: '101',
    typeParams: { length: 4 },
  },
  {
    codecId: 'pg/numeric@1',
    label: 'decimal at its declared precision and scale',
    value: '-999.99',
    typeParams: { precision: 5, scale: 2 },
  },
  { codecId: 'pg/int@1', label: 'int4 upper bound', value: 2147483647 },
  { codecId: 'pg/varbit@1', label: 'bit string', value: '1010' },
  { codecId: 'pg/bytea@1', label: 'byte string', value: new Uint8Array([0, 1, 255]) },
  // RFC 2045 base64 breaks every 76 characters, which is 57 bytes in. A value
  // has to cross that to show whether the projection carries the break through.
  {
    codecId: 'pg/bytea@1',
    label: 'byte string one past the base64 line break',
    value: Uint8Array.from({ length: 57 }, (_, index) => index),
  },
  // `bytea_output` decides the text PostgreSQL prints for a row and for the projection alike.
  {
    codecId: 'pg/bytea@1',
    label: 'bytes, a backslash and a quote under bytea_output escape',
    value: Uint8Array.from([0x00, 0xff, 0x41, 0x20, 0x5c, 0x27, 0x7e, 0x7f]),
    setupSql: ["SET bytea_output = 'escape'"],
  },
  {
    codecId: 'pg/bytea@1',
    label: 'no bytes under bytea_output escape',
    value: new Uint8Array([]),
    setupSql: ["SET bytea_output = 'escape'"],
  },
  {
    codecId: 'pg/bytea@1',
    label: 'byte string spanning several base64 line breaks',
    value: Uint8Array.from({ length: 200 }, (_, index) => (index * 7) % 256),
  },
  // The Temporal-backed codecs' application value is a `Temporal.*`, so a case is written as the
  // value itself rather than as text. `toDataTypeValue` writes the data type's canonical form and the
  // projection renders whatever PostgreSQL emits for the column; the harness compares the two in
  // canonical form. A `Temporal` value is not deep-equal to its copy, so these cases give the
  // round trip its own equality.
  {
    codecId: 'pg/date-temporal@1',
    label: 'calendar date',
    value: Temporal.PlainDate.from('2026-01-02'),
    valueEquality: plainDatesEqual,
    projectionEquality: plainDatesEqual,
  },
  {
    codecId: 'pg/timestamp-temporal@1',
    label: 'microsecond precision',
    value: Temporal.PlainDateTime.from('2026-01-02T03:04:05.123456'),
    typeParams: { precision: 6 },
    valueEquality: plainDateTimesEqual,
    projectionEquality: plainDateTimesEqual,
  },
  {
    codecId: 'pg/timestamptz-temporal@1',
    label: 'microsecond precision at UTC',
    value: Temporal.Instant.from('2026-01-02T03:04:05.123456Z'),
    typeParams: { precision: 6 },
    valueEquality: instantsEqual,
    projectionEquality: instantsEqual,
  },
  {
    codecId: 'pg/time-temporal@1',
    label: 'microsecond precision',
    value: Temporal.PlainTime.from('03:04:05.123456'),
    typeParams: { precision: 6 },
    valueEquality: plainTimesEqual,
    projectionEquality: plainTimesEqual,
  },
  {
    codecId: 'pg/timestamptz-date@1',
    label: 'millisecond precision at UTC',
    value: new Date('2026-01-02T03:04:05.123Z'),
    typeParams: { precision: 3 },
    valueEquality: (left, right) =>
      left instanceof Date && right instanceof Date && left.getTime() === right.getTime(),
    projectionEquality: (left, right) =>
      left instanceof Date && right instanceof Date && left.getTime() === right.getTime(),
  },
  // A timestamp read as a Date or a Temporal.Instant names the stored date and time in UTC, so a
  // hostile session time zone must not move it.
  {
    codecId: 'pg/timestamp-date@1',
    label: 'millisecond precision',
    value: new Date('2026-01-02T03:04:05.123Z'),
    typeParams: { precision: 3 },
    valueEquality: datesEqual,
    projectionEquality: datesEqual,
  },
  {
    codecId: 'pg/timestamp-date@1',
    label: 'a year before Christ under a hostile time zone',
    value: new Date('-000043-03-15T12:00:00.000Z'),
    setupSql: ["SET TimeZone = 'Asia/Kolkata'"],
    valueEquality: datesEqual,
    projectionEquality: datesEqual,
  },
  {
    codecId: 'pg/timestamp-date@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 3 },
    nullValue: true,
  },
  {
    codecId: 'pg/timestamp-instant@1',
    label: 'microsecond precision',
    value: Temporal.Instant.from('2026-01-02T03:04:05.123456Z'),
    typeParams: { precision: 6 },
    valueEquality: instantsEqual,
    projectionEquality: instantsEqual,
  },
  {
    codecId: 'pg/timestamp-instant@1',
    label: 'a year past 9999 under a hostile time zone',
    value: Temporal.Instant.from('+012026-01-02T03:04:05Z'),
    setupSql: ["SET TimeZone = 'Asia/Kolkata'"],
    valueEquality: instantsEqual,
    projectionEquality: instantsEqual,
  },
  {
    codecId: 'pg/timestamp-instant@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  // The `*-string` codecs' application value is the ISO 8601 stored form of the value, which they
  // read from the text PostgreSQL prints whether the column is read flat or built into a JSON
  // document, in any session time zone.
  { codecId: 'pg/date-string@1', label: 'calendar date', value: '2026-01-02' },
  {
    codecId: 'pg/timestamp-string@1',
    label: 'microsecond precision',
    value: '2026-01-02T03:04:05.123456',
    typeParams: { precision: 6 },
  },
  {
    codecId: 'pg/timestamptz-string@1',
    label: 'microsecond precision at UTC',
    value: '2026-01-02T03:04:05.123456Z',
    typeParams: { precision: 6 },
  },
  {
    codecId: 'pg/time-string@1',
    label: 'microsecond precision',
    value: '03:04:05.123456',
    typeParams: { precision: 6 },
  },
  { codecId: 'pg/timetz@1', label: 'time of day at UTC', value: '03:04:05Z' },
  {
    codecId: 'pg/timetz@1',
    label: 'time of day at UTC under a hostile session',
    value: '03:04:05Z',
    setupSql: HOSTILE_TEMPORAL_SESSION,
  },
  // Values PostgreSQL prints with ` BC`, with an offset that has seconds, and to a precision below six digits, read
  // back in their ISO 8601 form.
  { codecId: 'pg/date-string@1', label: 'a year before Christ', value: '-000043-03-15' },
  {
    codecId: 'pg/timestamp-string@1',
    label: 'a year before Christ',
    value: '-000043-03-15T12:00:00',
    typeParams: { precision: 6 },
  },
  {
    codecId: 'pg/timestamptz-string@1',
    label: 'a year before Christ at UTC',
    value: '-000043-03-15T12:00:00Z',
    typeParams: { precision: 6 },
  },
  {
    codecId: 'pg/timestamptz-string@1',
    label: 'an offset with seconds, in the local mean time of Amsterdam',
    value: '1800-01-01T00:00:00Z',
    typeParams: { precision: 6 },
    setupSql: ["SET TimeZone = 'Europe/Amsterdam'"],
  },
  {
    codecId: 'pg/timestamptz-string@1',
    label: 'the same instant in a session in Tokyo',
    value: '2026-01-02T03:04:05.123456Z',
    typeParams: { precision: 6 },
    setupSql: ["SET TimeZone = 'Asia/Tokyo'"],
  },
  {
    codecId: 'pg/time-string@1',
    label: 'millisecond precision',
    value: '12:34:56.123',
    typeParams: { precision: 3 },
  },
  { codecId: 'pg/timetz@1', label: 'an offset with seconds', value: '12:00:00+01:30:15' },
  // An interval's application value is its three stored fields. A month has no
  // fixed length, so `{ months: 1 }` and `{ days: 30 }` stay distinct rather than
  // collapsing through a common epoch; the ISO string is the JSON side only.
  { codecId: 'pg/interval@1', label: 'one month', value: interval({ months: 1 }) },
  { codecId: 'pg/interval@1', label: 'thirty days', value: interval({ days: 30 }) },
  {
    codecId: 'pg/interval@1',
    label: 'every component',
    value: interval({ months: 14, days: 3, micros: 14_706_000_000n }),
  },
  {
    codecId: 'pg/interval@1',
    label: 'fractional seconds',
    value: interval({ micros: 1_234_567n }),
  },
  {
    codecId: 'pg/interval@1',
    label: 'seven fractional digits round as the database rounds',
    value: interval({ micros: 1_123_457n }),
  },
  { codecId: 'pg/interval@1', label: 'mixed signs', value: interval({ months: 1, days: -1 }) },
  {
    codecId: 'pg/interval@1',
    label: 'wholly negative',
    value: interval({ months: -1, days: -1, micros: -1_250_000n }),
  },
  { codecId: 'pg/interval@1', label: 'zero', value: interval({}) },
  // An include reads the text PostgreSQL prints, as a row does, so `fromWire` reads every IntervalStyle.
  ...(['postgres_verbose', 'sql_standard', 'iso_8601'] as const).flatMap((style) =>
    (
      [
        ['every component', interval({ months: 14, days: 3, micros: 14_706_500_000n })],
        ['mixed signs', interval({ months: 14, days: -3, micros: 14_400_000_000n })],
        ['wholly negative', interval({ days: -1, micros: -7_384_000_000n })],
        ['a negative time', interval({ micros: -1_500_000n })],
        ['zero', interval({})],
      ] as const
    ).map(([label, value]) => ({
      codecId: 'pg/interval@1',
      label: `${label} under IntervalStyle ${style}`,
      value,
      setupSql: [`SET IntervalStyle = '${style}'`],
    })),
  ),
  {
    codecId: 'pg/interval@1',
    label: 'months past a year, which the ISO rendering normalises but the value keeps',
    value: interval({ months: 13 }),
  },
  {
    codecId: 'pg/interval@1',
    label: 'every component under a hostile session',
    value: interval({ months: 14, days: 3, micros: 14_706_000_000n }),
    setupSql: HOSTILE_TEMPORAL_SESSION,
  },
  {
    codecId: 'pg/interval@1',
    label: 'mixed signs under a hostile session',
    value: interval({ months: 1, days: -1 }),
    setupSql: HOSTILE_TEMPORAL_SESSION,
  },
  // An interval read as a string is the ISO 8601 duration pg/interval stores, whatever the session's IntervalStyle.
  { codecId: 'pg/interval-string@1', label: 'one month', value: 'P1M' },
  { codecId: 'pg/interval-string@1', label: 'every component', value: 'P1Y2M3DT4H5M6.5S' },
  { codecId: 'pg/interval-string@1', label: 'mixed signs', value: 'P1M-1DT-1H' },
  { codecId: 'pg/interval-string@1', label: 'zero', value: 'PT0S' },
  ...(['postgres_verbose', 'sql_standard', 'iso_8601'] as const).map((style) => ({
    codecId: 'pg/interval-string@1',
    label: `mixed signs under IntervalStyle ${style}`,
    value: 'P1Y2M-3DT4H',
    setupSql: [`SET IntervalStyle = '${style}'`],
  })),
  {
    codecId: 'pg/interval-string@1',
    label: 'every component under a hostile session',
    value: 'P1Y2M3DT4H5M6.5S',
    setupSql: HOSTILE_TEMPORAL_SESSION,
  },
  { codecId: 'pg/interval-string@1', label: 'null', value: undefined, nullValue: true },
  { codecId: 'pg/json@1', label: 'document', value: { a: 1, b: ['x'] } },
  { codecId: 'pg/jsonb@1', label: 'document', value: { a: 1, b: ['x'] } },
  // A document that is a string is where a JSON value and the JSON text of a document differ: the
  // projection has to carry the text, which `fromWire` parses, or `"42"` would come back as `42`.
  { codecId: 'pg/json@1', label: 'string document that reads as a number', value: '42' },
  { codecId: 'pg/jsonb@1', label: 'string document that reads as a number', value: '42' },
  { codecId: 'pg/json@1', label: 'string document that is not JSON text', value: 'hello' },
  { codecId: 'pg/jsonb@1', label: 'string document that is not JSON text', value: 'hello' },
  {
    codecId: 'pg/uuid@1',
    label: 'uuid',
    value: '123e4567-e89b-12d3-a456-426614174000',
  },
  { codecId: 'pg/inet@1', label: 'ipv4 address', value: '192.168.0.1' },
  { codecId: 'pg/xml@1', label: 'xml element', value: '<a href="x">b &amp; c</a>' },
  { codecId: 'pg/xml@1', label: 'xml content fragment', value: 'text<b/>more' },
  { codecId: 'pg/oid@1', label: 'oid lower bound', value: 0 },
  { codecId: 'pg/oid@1', label: 'oid upper bound', value: 4294967295 },
  { codecId: 'pg/money@1', label: 'money under 1000', value: '12.50' },
  { codecId: 'pg/money@1', label: 'money of 1000 or more', value: '1234567.89' },
  { codecId: 'pg/money@1', label: 'negative money', value: '-1234.56' },
  { codecId: 'pg/money@1', label: 'negative money under one', value: '-0.05' },
  { codecId: 'pg/money@1', label: 'money upper bound', value: '92233720368547758.07' },
  { codecId: 'pg/money@1', label: 'money lower bound', value: '-92233720368547758.08' },
  { codecId: 'pg/tsquery@1', label: 'tsquery in its canonical form', value: "'zebra' & !'graze'" },
  {
    codecId: 'sql/raw@1',
    typeParams: { sql: 'circle' },
    columnType: 'circle',
    literalValuesAbsent: true,
    label: 'circle as Postgres prints it',
    value: '<(0,0),1>',
  },
  { codecId: 'pg/text-array@1', columnType: 'text[]', label: 'string array', value: ['a', 'b'] },
  {
    codecId: 'pg/text-array@1',
    columnType: 'text[]',
    label: 'elements containing array-literal punctuation',
    value: ['a,b', '{c}', 'd"e', 'f\\g', '', ' h '],
  },
  {
    codecId: 'pg/text@1',
    label: 'text needing JSON escaping',
    value: 'quote " backslash \\ newline \n tab \t',
  },
  { codecId: 'pg/text@1', label: 'text beyond the basic plane', value: 'a\u{1F600}b' },
  {
    codecId: 'pg/varchar@1',
    label: 'text needing JSON escaping',
    value: 'quote " backslash \\ newline \n',
  },
  { codecId: 'pg/char@1', label: 'character beyond the basic plane', value: '\u{1F600}' },
  { codecId: 'sql/text@1', label: 'text needing JSON escaping', value: 'quote " backslash \\' },
  { codecId: 'pg/float4@1', label: 'float not exactly representable', value: 0.1 },
  { codecId: 'pg/int2@1', label: 'int2 upper bound', value: 32767 },
  { codecId: 'pg/int2@1', label: 'int2 lower bound', value: -32768 },
  { codecId: 'pg/float8@1', label: 'not a number', value: Number.NaN },
  { codecId: 'pg/float8@1', label: 'positive infinity', value: Number.POSITIVE_INFINITY },
  { codecId: 'pg/float8@1', label: 'negative infinity', value: Number.NEGATIVE_INFINITY },
  { codecId: 'pg/float4@1', label: 'not a number', value: Number.NaN },
  { codecId: 'pg/float4@1', label: 'positive infinity', value: Number.POSITIVE_INFINITY },
  { codecId: 'pg/float4@1', label: 'negative infinity', value: Number.NEGATIVE_INFINITY },
  { codecId: 'pg/float@1', label: 'not a number', value: Number.NaN },
  { codecId: 'pg/float@1', label: 'positive infinity', value: Number.POSITIVE_INFINITY },
  { codecId: 'pg/float@1', label: 'negative infinity', value: Number.NEGATIVE_INFINITY },
  { codecId: 'sql/float@1', label: 'not a number', value: Number.NaN },
  { codecId: 'sql/float@1', label: 'positive infinity', value: Number.POSITIVE_INFINITY },
  { codecId: 'sql/float@1', label: 'negative infinity', value: Number.NEGATIVE_INFINITY },
  { codecId: 'pg/int4@1', label: 'int4 upper bound', value: 2147483647 },
  { codecId: 'pg/int4@1', label: 'int4 lower bound', value: -2147483648 },
  { codecId: 'sql/int@1', label: 'int4 lower bound', value: -2147483648 },
  { codecId: 'pg/bool@1', label: 'false', value: false },
  { codecId: 'pg/inet@1', label: 'ipv6 address', value: '::1' },
  { codecId: 'pg/inet@1', label: 'network with a prefix length', value: '10.0.0.0/8' },
  { codecId: 'pg/varbit@1', label: 'empty bit string', value: '' },
  { codecId: 'pg/text-array@1', columnType: 'text[]', label: 'empty array', value: [] },
  { codecId: 'pg/text-array@1', columnType: 'text[]', label: 'NULL element', value: ['a', null] },
  { codecId: 'pg/text@1', label: 'empty text', value: '' },
  { codecId: 'pg/date-string@1', label: 'infinity', value: 'infinity' },
  { codecId: 'pg/timestamptz-string@1', label: 'negative infinity', value: '-infinity' },
  {
    codecId: 'pg/jsonb@1',
    label: 'document whose keys jsonb reorders',
    value: { zebra: 1, a: 2, mm: 3 },
  },
  {
    codecId: 'pg/json@1',
    label: 'document with strings needing escaping',
    value: { 'k"y': 'v\\a"l', nested: ['x\ny'] },
  },
  // Every column can be NULL, and no `value` denotes it: NULL is a state of the
  // column rather than something a codec can be handed. Most codecs reject
  // `null`; the JSON codecs accept it, but there `value: null` means a JSON
  // `null` document stored in the column, not an empty column. A NULL case
  // stores SQL NULL and requires the projection to carry absence through as
  // absence — the dimension an assembled projection gets wrong by reporting an
  // absent value as a present one.
  {
    codecId: 'pg/bit@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/bool@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/bytea@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/char@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/enum@1',
    label: 'null',
    value: undefined,
    typeParams: { typeName: ENUM_TYPE },
    nullValue: true,
  },
  {
    codecId: 'pg/float4@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/float8@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/float@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/inet@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/tsquery@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/xml@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/oid@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/money@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'sql/raw@1',
    typeParams: { sql: 'circle' },
    columnType: 'circle',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/int2@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/int4@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/int8@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/int8number@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/int@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/interval@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/json@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/jsonb@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/numeric-bigdecimal@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/numeric@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/text-array@1',
    columnType: 'text[]',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/text@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/date-temporal@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/timestamp-temporal@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 6 },
    nullValue: true,
  },
  {
    codecId: 'pg/timestamptz-temporal@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 6 },
    nullValue: true,
  },
  {
    codecId: 'pg/time-temporal@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 6 },
    nullValue: true,
  },
  {
    codecId: 'pg/date-string@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/timestamp-string@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 6 },
    nullValue: true,
  },
  {
    codecId: 'pg/timestamptz-date@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 3 },
    nullValue: true,
  },
  {
    codecId: 'pg/timestamptz-string@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 6 },
    nullValue: true,
  },
  {
    codecId: 'pg/time-string@1',
    label: 'null',
    value: undefined,
    typeParams: { precision: 6 },
    nullValue: true,
  },
  {
    codecId: 'pg/timetz@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/unboundedint@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/uuid@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/varbit@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'pg/varchar@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'sql/char@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'sql/float@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'sql/int@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'sql/text@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
  {
    codecId: 'sql/varchar@1',
    label: 'null',
    value: undefined,
    nullValue: true,
  },
];
