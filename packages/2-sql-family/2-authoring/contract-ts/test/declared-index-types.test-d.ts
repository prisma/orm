import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import { describe, expectTypeOf, test } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { defineContract, field, model } from '../src/contract-builder';
import { sql } from '../src/exports/contract-builder';
import { columnDescriptor } from './helpers/column-descriptor';

const family = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
} as const satisfies FamilyPackRef<'sql'>;

const target = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
} as const satisfies TargetPackRef<'sql', 'postgres'>;

const int = () => field.column(columnDescriptor('pg/int4@1'));

const contract = defineContract({
  ...testTypeLookups,
  family,
  target,
  createNamespace: createTestSqlNamespace,
  models: {
    Ticket: model('Ticket', {
      fields: { id: int().id(), seat: int(), row: int(), venue: int(), label: int(), code: int() },
    }).sql(({ cols, constraints }) => ({
      table: 'tickets',
      indexes: [
        constraints.index([cols.seat, cols.row], { name: 'tickets_seat', unique: true }),
        constraints.index([cols.venue], {
          name: 'tickets_venue',
          unique: true,
          where: sql`venue > 0`,
        }),
        constraints.index({ expression: sql`abs(label)`, name: 'tickets_label', unique: true }),
        constraints.index([cols.code], { name: 'tickets_code' }),
      ],
    })),
    RawTicket: model('RawTicket', {
      fields: { id: int().id(), seat: int(), venue: int(), label: int(), code: int() },
    }).sql({
      table: 'raw_tickets',
      indexes: [
        { kind: 'index', fields: ['seat'], name: 'raw_seat', unique: true },
        {
          kind: 'index',
          fields: ['venue'],
          name: 'raw_venue',
          unique: true,
          where: sql`venue > 0`,
        },
        { kind: 'index', expression: sql`abs(label)`, name: 'raw_label', unique: true },
        { kind: 'index', fields: ['code'], name: 'raw_code' },
      ],
    }),
  },
});

type Index =
  (typeof contract)['storage']['namespaces']['public']['entries']['table']['tickets']['indexes'][number];
type Named<Prefix extends string> = Extract<Index, { readonly prefix: Prefix }>;
type RawIndex =
  (typeof contract)['storage']['namespaces']['public']['entries']['table']['raw_tickets']['indexes'][number];
type RawNamed<Prefix extends string> = Extract<RawIndex, { readonly prefix: Prefix }>;

describe('a declared index is typed as the emitted contract types it', () => {
  test('a unique index has its columns and unique: true', () => {
    expectTypeOf<Named<'tickets_seat'>['columns']>().toEqualTypeOf<readonly ['seat', 'row']>();
    expectTypeOf<Named<'tickets_seat'>['unique']>().toEqualTypeOf<true>();
    expectTypeOf<Named<'tickets_seat'>>().not.toHaveProperty('where');
    expectTypeOf<Named<'tickets_seat'>>().not.toHaveProperty('expression');
  });

  test('a partial unique index has its condition', () => {
    expectTypeOf<Named<'tickets_venue'>['columns']>().toEqualTypeOf<readonly ['venue']>();
    expectTypeOf<Named<'tickets_venue'>['unique']>().toEqualTypeOf<true>();
    expectTypeOf<Named<'tickets_venue'>['where']>().toEqualTypeOf<string>();
  });

  test('an expression unique index has its expression in place of columns', () => {
    expectTypeOf<Named<'tickets_label'>['expression']>().toEqualTypeOf<string>();
    expectTypeOf<Named<'tickets_label'>['unique']>().toEqualTypeOf<true>();
    expectTypeOf<Named<'tickets_label'>>().not.toHaveProperty('columns');
  });

  test('a plain index has unique: false', () => {
    expectTypeOf<Named<'tickets_code'>['columns']>().toEqualTypeOf<readonly ['code']>();
    expectTypeOf<Named<'tickets_code'>['unique']>().toEqualTypeOf<false>();
    expectTypeOf<Named<'tickets_code'>>().not.toHaveProperty('where');
  });
});

describe('an index declared as a plain object is typed from what the object says', () => {
  test('a unique index keeps unique: true and has no condition', () => {
    expectTypeOf<RawNamed<'raw_seat'>['columns']>().toEqualTypeOf<readonly ['seat']>();
    expectTypeOf<RawNamed<'raw_seat'>['unique']>().toEqualTypeOf<true>();
    expectTypeOf<RawNamed<'raw_seat'>>().not.toHaveProperty('where');
  });

  test('a partial unique index has its condition', () => {
    expectTypeOf<RawNamed<'raw_venue'>['unique']>().toEqualTypeOf<true>();
    expectTypeOf<RawNamed<'raw_venue'>['where']>().toEqualTypeOf<string>();
  });

  test('an expression unique index has its expression in place of columns', () => {
    expectTypeOf<RawNamed<'raw_label'>['expression']>().toEqualTypeOf<string>();
    expectTypeOf<RawNamed<'raw_label'>>().not.toHaveProperty('columns');
  });

  test('a plain index has unique: false', () => {
    expectTypeOf<RawNamed<'raw_code'>['unique']>().toEqualTypeOf<false>();
    expectTypeOf<RawNamed<'raw_code'>>().not.toHaveProperty('where');
  });
});
