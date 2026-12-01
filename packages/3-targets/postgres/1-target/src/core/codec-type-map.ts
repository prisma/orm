/**
 * Internal codec descriptor map and `CodecTypes` materialisation for the Postgres target.
 *
 * Why this lives in `core/` even though the public origin of `CodecTypes` is `exports/codec-types.ts`:
 *
 * - The descriptor map (`codecDescriptorMap`) and the `Resolve<T>` helper are implementation detail; they shouldn't appear on the public package surface.
 * - The `CodecTypes` *materialisation* (the `Resolve<...>` application) must still happen at the public boundary so tsdown's DTS bundler resolves consumer-side `pack.d.mts` references via the public entry point rather than a hash-named internal chunk (the `TS2742` family). `exports/codec-types.ts` re-exports `CodecTypes` from here as a type alias, which preserves the materialisation site at the public surface.
 */

import type { ExtractCodecTypes } from '@internal/sql-relational-core/ast';
import {
  pgBitDescriptor,
  pgBoolDescriptor,
  pgByteaDescriptor,
  pgCharDescriptor,
  pgEnumDescriptor,
  pgFloat4Descriptor,
  pgFloat8Descriptor,
  pgFloatDescriptor,
  pgInetDescriptor,
  pgInt2Descriptor,
  pgInt4Descriptor,
  pgInt8Descriptor,
  pgInt8NumberDescriptor,
  pgIntDescriptor,
  pgIntervalDescriptor,
  pgJsonbDescriptor,
  pgJsonDescriptor,
  pgMoneyDescriptor,
  pgNumericBigDecimalDescriptor,
  pgNumericDescriptor,
  pgOidDescriptor,
  pgTextDescriptor,
  pgTimetzDescriptor,
  pgTsqueryDescriptor,
  pgUnboundedIntDescriptor,
  pgUuidDescriptor,
  pgVarbitDescriptor,
  pgVarcharDescriptor,
  pgXmlDescriptor,
  postgresSqlCharDescriptor,
  postgresSqlFloatDescriptor,
  postgresSqlIntDescriptor,
  postgresSqlRawDescriptor,
  postgresSqlTextDescriptor,
  postgresSqlVarcharDescriptor,
} from './codecs';
import { pgTimestampDateDescriptor, pgTimestamptzDateDescriptor } from './date-codecs';
import { pgIntervalStringDescriptor } from './interval-string-codec';
import {
  pgDateTemporalDescriptor,
  pgTimestampInstantDescriptor,
  pgTimestampTemporalDescriptor,
  pgTimestamptzTemporalDescriptor,
  pgTimeTemporalDescriptor,
} from './temporal-codecs';
import {
  pgDateStringDescriptor,
  pgTimeStringDescriptor,
  pgTimestampStringDescriptor,
  pgTimestamptzStringDescriptor,
} from './temporal-string-codecs';

export const codecDescriptorMap = {
  char: postgresSqlCharDescriptor,
  varchar: postgresSqlVarcharDescriptor,
  int: postgresSqlIntDescriptor,
  float: postgresSqlFloatDescriptor,
  'sql-text': postgresSqlTextDescriptor,
  text: pgTextDescriptor,
  enum: pgEnumDescriptor,
  character: pgCharDescriptor,
  'character varying': pgVarcharDescriptor,
  integer: pgIntDescriptor,
  'double precision': pgFloatDescriptor,
  int4: pgInt4Descriptor,
  int2: pgInt2Descriptor,
  int8: pgInt8Descriptor,
  int8number: pgInt8NumberDescriptor,
  float4: pgFloat4Descriptor,
  float8: pgFloat8Descriptor,
  numeric: pgNumericDescriptor,
  'numeric-bigdecimal': pgNumericBigDecimalDescriptor,
  unboundedint: pgUnboundedIntDescriptor,
  'date-temporal': pgDateTemporalDescriptor,
  'timestamp-temporal': pgTimestampTemporalDescriptor,
  'timestamptz-temporal': pgTimestamptzTemporalDescriptor,
  'time-temporal': pgTimeTemporalDescriptor,
  'date-string': pgDateStringDescriptor,
  'timestamp-string': pgTimestampStringDescriptor,
  'timestamptz-string': pgTimestamptzStringDescriptor,
  'timestamptz-date': pgTimestamptzDateDescriptor,
  'timestamp-date': pgTimestampDateDescriptor,
  'timestamp-instant': pgTimestampInstantDescriptor,
  'time-string': pgTimeStringDescriptor,
  timetz: pgTimetzDescriptor,
  bool: pgBoolDescriptor,
  bit: pgBitDescriptor,
  'bit varying': pgVarbitDescriptor,
  xml: pgXmlDescriptor,
  oid: pgOidDescriptor,
  money: pgMoneyDescriptor,
  bytea: pgByteaDescriptor,
  uuid: pgUuidDescriptor,
  inet: pgInetDescriptor,
  interval: pgIntervalDescriptor,
  'interval-string': pgIntervalStringDescriptor,
  json: pgJsonDescriptor,
  jsonb: pgJsonbDescriptor,
  tsquery: pgTsqueryDescriptor,
  raw: postgresSqlRawDescriptor,
} as const;

export type Resolve<T> = { readonly [K in keyof T]: { readonly [P in keyof T[K]]: T[K][P] } };

export type CodecDescriptorMap = typeof codecDescriptorMap;

export type ExtractedCodecTypes = ExtractCodecTypes<CodecDescriptorMap>;
