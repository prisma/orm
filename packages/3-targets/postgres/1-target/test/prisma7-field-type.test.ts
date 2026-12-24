import type { ReportedSqlType } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { prisma7FieldTypeOf } from '../src/core/prisma7-field-type';

const reported = (text: string, kind?: string): ReportedSqlType => ({
  text,
  kind,
  schema: undefined,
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
    ['interval', 'Unsupported("interval")'],
    ['point', 'Unsupported("point")'],
  ])('%s as %s', (text, fieldType) => {
    expect(prisma7FieldTypeOf(reported(text), false)).toBe(fieldType);
  });

  it('writes a list before the attribute', () => {
    expect([
      prisma7FieldTypeOf(reported('character varying(9)'), true),
      prisma7FieldTypeOf(reported('point'), true),
      prisma7FieldTypeOf(reported('mood', 'enum'), true),
    ]).toEqual([
      'String[] @db.VarChar(9)',
      'Unsupported("point[]")',
      'a list of the enum that maps to mood',
    ]);
  });
});
