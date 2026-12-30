import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import { describe, expectTypeOf, test } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { defineContract, field, model, rel } from '../src/contract-builder';
import { type SqlExpression, sql } from '../src/exports/contract-builder';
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

declare const scoped: boolean;

type VenueIndex = {
  readonly kind: 'index';
  readonly fields: readonly ['venue'];
  readonly name: 'raw_union';
  readonly unique: true;
};
declare const maybePartial: VenueIndex | (VenueIndex & { readonly where: SqlExpression });

const Parent = model('Parent', { fields: { id: int().id() } }).sql({ table: 'parents' });
const Child = model('Child', {
  fields: { id: int().id(), pa: int(), pb: int(), pc: int(), pd: int() },
  relations: {
    a: rel.belongsTo(Parent, { from: 'pa', to: 'id' }).sql({ fk: { index: true } }),
    b: rel.belongsTo(Parent, { from: 'pb', to: 'id' }).sql({ fk: { index: true } }),
    c: rel.belongsTo(Parent, { from: 'pc', to: 'id' }).sql({ fk: { index: true } }),
    d: rel.belongsTo(Parent, { from: 'pd', to: 'id' }).sql({ fk: { index: true } }),
  },
}).sql({
  table: 'children',
  indexes: [
    { kind: 'index', fields: ['pa'], name: 'child_pa' },
    { kind: 'index', fields: ['pb'], name: 'child_pb', where: sql`pb > 0` },
    { kind: 'index', fields: ['pc'], name: 'child_pc', type: 'hash' },
    { kind: 'index', fields: ['pd'], name: 'child_pd', ...(scoped ? { type: 'hash' } : {}) },
  ],
});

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
    Parent,
    Child,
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
        {
          kind: 'index',
          fields: ['code'],
          name: 'raw_maybe_options',
          type: 'gin',
          ...(scoped ? { options: { fastupdate: true } } : {}),
        },
        maybePartial,
        {
          kind: 'index',
          fields: ['label'],
          name: 'raw_maybe_map',
          ...(scoped ? { map: 'raw_label_key' } : {}),
        },
        {
          kind: 'index',
          fields: ['label'],
          name: 'raw_cb',
          type: 'gin',
          options: () => ({ fastupdate: true }) as const,
        },
        {
          kind: 'index',
          fields: ['code'],
          map: 'raw_code_gin',
          type: 'gin',
          options: { fastupdate: false },
        },
        {
          kind: 'index',
          fields: ['seat'],
          name: 'raw_scoped',
          unique: true,
          ...(scoped ? { where: sql`seat > 0` } : {}),
        },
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
type ChildIndex =
  (typeof contract)['storage']['namespaces']['public']['entries']['table']['children']['indexes'][number];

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

  test('a unique index whose condition may be spread in is typed as partial', () => {
    expectTypeOf<RawNamed<'raw_scoped'>['where']>().toEqualTypeOf<string>();
  });

  test('an index with a map, a type and options keeps them', () => {
    type Gin = Extract<RawIndex, { readonly name: 'raw_code_gin' }>;
    expectTypeOf<Gin['type']>().toEqualTypeOf<'gin'>();
    expectTypeOf<Gin['options']>().toEqualTypeOf<{ readonly fastupdate: false }>();
    expectTypeOf<Gin>().not.toHaveProperty('prefix');
  });

  test('only a plain index stands in for a foreign key backing index; a partial or typed one does not', () => {
    expectTypeOf<Extract<ChildIndex, { readonly prefix: 'children_pa_idx' }>>().toBeNever();
    expectTypeOf<
      Extract<ChildIndex, { readonly prefix: 'children_pb_idx' }>['columns']
    >().toEqualTypeOf<readonly ['pb']>();
    expectTypeOf<
      Extract<ChildIndex, { readonly prefix: 'children_pc_idx' }>['columns']
    >().toEqualTypeOf<readonly ['pc']>();
  });

  test('a condition in some members of a union of objects makes the index partial', () => {
    expectTypeOf<RawNamed<'raw_union'>['where']>().toEqualTypeOf<string>();
  });

  test('a map spread in conditionally names the index by the map or by its name', () => {
    type NamedByMap = Exclude<
      Extract<RawIndex, { readonly columns: readonly ['label'] }>,
      { readonly prefix: string }
    >;
    expectTypeOf<NamedByMap['name']>().toEqualTypeOf<string>();
    expectTypeOf<RawNamed<'raw_maybe_map'>['columns']>().toEqualTypeOf<readonly ['label']>();
  });

  test('a type spread in conditionally keeps the foreign key backing index', () => {
    expectTypeOf<
      Extract<ChildIndex, { readonly prefix: 'children_pd_idx' }>['columns']
    >().toEqualTypeOf<readonly ['pd']>();
  });

  test('options given as a function are typed as what it returns', () => {
    expectTypeOf<RawNamed<'raw_cb'>['options']>().toEqualTypeOf<{ readonly fastupdate: true }>();
  });

  test('a type or options spread in conditionally is an optional key', () => {
    type Pd = Extract<ChildIndex, { readonly prefix: 'child_pd' }>;
    expectTypeOf<Pd['type']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<
      Record<never, never> extends Pick<Pd, 'type'> ? true : false
    >().toEqualTypeOf<true>();
    type MaybeOptions = RawNamed<'raw_maybe_options'>;
    expectTypeOf<MaybeOptions['options']>().toEqualTypeOf<{ fastupdate: boolean } | undefined>();
    expectTypeOf<
      Record<never, never> extends Pick<MaybeOptions, 'options'> ? true : false
    >().toEqualTypeOf<true>();
  });
});
