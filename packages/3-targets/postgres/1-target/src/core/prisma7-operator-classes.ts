/** Prisma 7's named operator classes and the class each one is in PostgreSQL's catalog, as `prisma@7.10.0 migrate diff` writes it. */
const named = {
  ArrayOps: 'array_ops',
  BitMinMaxOps: 'bit_minmax_ops',
  BpcharBloomOps: 'bpchar_bloom_ops',
  BpcharMinMaxOps: 'bpchar_minmax_ops',
  ByteaBloomOps: 'bytea_bloom_ops',
  ByteaMinMaxOps: 'bytea_minmax_ops',
  DateBloomOps: 'date_bloom_ops',
  DateMinMaxMultiOps: 'date_minmax_multi_ops',
  DateMinMaxOps: 'date_minmax_ops',
  Float4BloomOps: 'float4_bloom_ops',
  Float4MinMaxMultiOps: 'float4_minmax_multi_ops',
  Float4MinMaxOps: 'float4_minmax_ops',
  Float8BloomOps: 'float8_bloom_ops',
  Float8MinMaxMultiOps: 'float8_minmax_multi_ops',
  Float8MinMaxOps: 'float8_minmax_ops',
  InetBloomOps: 'inet_bloom_ops',
  InetInclusionOps: 'inet_inclusion_ops',
  InetMinMaxMultiOps: 'inet_minmax_multi_ops',
  InetMinMaxOps: 'inet_minmax_ops',
  InetOps: 'inet_ops',
  Int2BloomOps: 'int2_bloom_ops',
  Int2MinMaxMultiOps: 'int2_minmax_multi_ops',
  Int2MinMaxOps: 'int2_minmax_ops',
  Int4BloomOps: 'int4_bloom_ops',
  Int4MinMaxMultiOps: 'int4_minmax_multi_ops',
  Int4MinMaxOps: 'int4_minmax_ops',
  Int8BloomOps: 'int8_bloom_ops',
  Int8MinMaxMultiOps: 'int8_minmax_multi_ops',
  Int8MinMaxOps: 'int8_minmax_ops',
  JsonbOps: 'jsonb_ops',
  JsonbPathOps: 'jsonb_path_ops',
  NumericBloomOps: 'numeric_bloom_ops',
  NumericMinMaxMultiOps: 'numeric_minmax_multi_ops',
  NumericMinMaxOps: 'numeric_minmax_ops',
  OidBloomOps: 'oid_bloom_ops',
  OidMinMaxMultiOps: 'oid_minmax_multi_ops',
  OidMinMaxOps: 'oid_minmax_ops',
  TextBloomOps: 'text_bloom_ops',
  TextMinMaxOps: 'text_minmax_ops',
  TextOps: 'text_ops',
  TimeBloomOps: 'time_bloom_ops',
  TimeMinMaxMultiOps: 'time_minmax_multi_ops',
  TimeMinMaxOps: 'time_minmax_ops',
  TimeTzBloomOps: 'timetz_bloom_ops',
  TimeTzMinMaxMultiOps: 'timetz_minmax_multi_ops',
  TimeTzMinMaxOps: 'timetz_minmax_ops',
  TimestampBloomOps: 'timestamp_bloom_ops',
  TimestampMinMaxMultiOps: 'timestamp_minmax_multi_ops',
  TimestampMinMaxOps: 'timestamp_minmax_ops',
  TimestampTzBloomOps: 'timestamptz_bloom_ops',
  TimestampTzMinMaxMultiOps: 'timestamptz_minmax_multi_ops',
  TimestampTzMinMaxOps: 'timestamptz_minmax_ops',
  UuidBloomOps: 'uuid_bloom_ops',
  UuidMinMaxMultiOps: 'uuid_minmax_multi_ops',
  UuidMinMaxOps: 'uuid_minmax_ops',
  VarBitMinMaxOps: 'varbit_minmax_ops',
} as const;

const IDENTIFIER = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)`;
const OPERATOR_CLASS = new RegExp(
  String.raw`^\s*(?:${IDENTIFIER}\s*\.\s*)?(${IDENTIFIER})\s*(\(.*\))?\s*$`,
  's',
);
/** In the place of an operator class, PostgreSQL reads these as a sort order. */
const SORT_ORDER = /^\s*(?:asc|desc)\s*$/i;
const UNQUALIFIED = new RegExp(String.raw`^\s*${IDENTIFIER}\s*$`);

/** The name an identifier in SQL text stands for: PostgreSQL lowers the ASCII letters of an unquoted one. */
function catalogName(identifier: string): string {
  return identifier.startsWith('"')
    ? identifier.slice(1, -1).replaceAll('""', '"')
    : identifier.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function raw(sql: string) {
  const [, identifier, parameters] = OPERATOR_CLASS.exec(sql) ?? [];
  if (identifier === undefined || SORT_ORDER.test(sql)) return { kind: 'notAClass' } as const;
  if (parameters !== undefined) return { kind: 'parameterized', unqualified: identifier } as const;
  return UNQUALIFIED.test(sql)
    ? ({ kind: 'class', name: catalogName(identifier) } as const)
    : ({ kind: 'schemaQualified', unqualified: identifier } as const);
}

/** How the Prisma 7 source reads `ops` on an index field of a PostgreSQL schema. */
export const prisma7PostgresOperatorClasses = { named, raw } as const;
