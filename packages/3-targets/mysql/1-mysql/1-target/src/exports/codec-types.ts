/**
 * Codec type definitions for the MySQL target. Declared here rather than re-exported, so a downstream `.d.mts` names this entry point instead of a hash-named chunk.
 */

import type { ExtractCodecTypes } from '@internal/sql-relational-core/ast';
import { mysqlBooleanDescriptor } from '../core/boolean-codec';
import {
  mysqlBigintDescriptor,
  mysqlBigintNumberDescriptor,
  mysqlDatetimeDescriptor,
  mysqlDoubleDescriptor,
  mysqlEnumDescriptor,
  mysqlIntDescriptor,
  mysqlSqlCharDescriptor,
  mysqlSqlRawDescriptor,
  mysqlSqlVarcharDescriptor,
  mysqlTextDescriptor,
} from '../core/codecs';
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
} from '../core/date-time-codecs';
import { mysqlDecimalBigDecimalDescriptor } from '../core/decimal-bigdecimal-codec';
import { mysqlDecimalDescriptor } from '../core/decimal-codec';
import { mysqlJsonDescriptor } from '../core/json-codec';
import { mysqlLongblobDescriptor } from '../core/longblob-codec';

const codecDescriptorMap = {
  char: mysqlSqlCharDescriptor,
  varchar: mysqlSqlVarcharDescriptor,
  raw: mysqlSqlRawDescriptor,
  text: mysqlTextDescriptor,
  int: mysqlIntDescriptor,
  bigint: mysqlBigintDescriptor,
  bigintnumber: mysqlBigintNumberDescriptor,
  double: mysqlDoubleDescriptor,
  decimal: mysqlDecimalDescriptor,
  'decimal-bigdecimal': mysqlDecimalBigDecimalDescriptor,
  boolean: mysqlBooleanDescriptor,
  longblob: mysqlLongblobDescriptor,
  json: mysqlJsonDescriptor,
  datetime: mysqlDatetimeDescriptor,
  'datetime-temporal': mysqlDatetimeTemporalDescriptor,
  'datetime-string': mysqlDatetimeStringDescriptor,
  'timestamp-date': mysqlTimestampDateDescriptor,
  'timestamp-temporal': mysqlTimestampTemporalDescriptor,
  'timestamp-string': mysqlTimestampStringDescriptor,
  'date-string': mysqlDateStringDescriptor,
  'date-temporal': mysqlDateTemporalDescriptor,
  'time-string': mysqlTimeStringDescriptor,
  'time-temporal': mysqlTimeTemporalDescriptor,
  'duration-string': mysqlDurationStringDescriptor,
  enum: mysqlEnumDescriptor,
} as const;

type Resolve<T> = { readonly [K in keyof T]: { readonly [P in keyof T[K]]: T[K][P] } };

export type CodecTypes = Resolve<ExtractCodecTypes<typeof codecDescriptorMap>>;
