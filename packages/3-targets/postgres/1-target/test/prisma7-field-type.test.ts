import type { ReportedSqlType } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { prisma7FieldTypeOf } from '../src/core/prisma7-field-type';

const reported = (text: string, kind?: string, schema = 'pg_catalog'): ReportedSqlType => ({
  text,
  kind,
  schema,
  name: undefined,
});

describe('the field type a Prisma 7 schema states a view column with', () => {
  it.each([
    ['bigint', 'BigInt'],
    ['integer', 'Int'],
    ['text', 'String'],
    ['numeric', 'Decimal'],
    ['numeric(65,30)', 'Decimal'],
    ['numeric(12,4)', 'Decimal @db.Decimal(12, 4)'],
    ['double precision', 'Float'],
    ['real', 'Float @db.Real'],
    ['smallint', 'Int @db.SmallInt'],
    ['character varying(255)', 'String @db.VarChar(255)'],
    ['character varying', 'String @db.VarChar'],
    ['timestamp(3) without time zone', 'DateTime'],
    ['timestamp without time zone', 'DateTime @db.Timestamp(6)'],
    ['timestamp(3) with time zone', 'DateTime @db.Timestamptz(3)'],
    ['date', 'DateTime @db.Date'],
    ['jsonb', 'Json'],
    ['json', 'Json @db.Json'],
    ['uuid', 'String @db.Uuid'],
    ['citext', 'String @db.Citext'],
    ['character(3)', 'String @db.Char(3)'],
    ['bpchar', 'String @db.Char'],
    ['"bit"', 'String @db.Bit'],
    ['interval', 'Unsupported("interval")'],
    ['point', 'Unsupported("point")'],
  ])('%s as %s', (text, fieldType) => {
    expect(prisma7FieldTypeOf(reported(text), false, 'public')).toBe(fieldType);
  });

  it('has none for an enum of another schema than the view', () => {
    expect(
      prisma7FieldTypeOf(reported('reports.mood', 'enum', 'reports'), false, 'public'),
    ).toBeUndefined();
  });

  it('writes a list before the attribute', () => {
    expect([
      prisma7FieldTypeOf(reported('character varying(9)'), true, 'public'),
      prisma7FieldTypeOf(reported('point'), true, 'public'),
      prisma7FieldTypeOf(reported('mood', 'enum', 'public'), true, 'public'),
    ]).toEqual([
      'String[] @db.VarChar(9)',
      'Unsupported("point[]")',
      'a list of the enum that maps to mood',
    ]);
  });
});
