import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import type { IndexColumn } from '@internal/sql-contract/index-naming';
import { describe, expectTypeOf, test } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { defineContract, field, model, sort } from '../src/contract-builder';
import type { ColumnRef, IndexColumnOrdering, SortedColumnRef } from '../src/contract-dsl';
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

declare const wideOrdering: IndexColumnOrdering;
declare const newestFirst: boolean;

const User = model('User', { fields: { id: int().id() } }).sql({ table: 'users' });

const contract = defineContract({
  ...testTypeLookups,
  family,
  target,
  createNamespace: createTestSqlNamespace,
  models: {
    User,
    Post: model('Post', {
      fields: {
        id: int().id(),
        userId: int().column('user_id'),
        createdAt: int().column('created_at'),
        title: int().optional(),
        score: int(),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'posts',
      indexes: [
        constraints.index([cols.title, sort(cols.createdAt, { direction: 'desc' })]),
        constraints.index([sort(cols.title, { nulls: 'first' })], { name: 'by_title' }),
        constraints.index([sort(cols.score, { direction: 'asc', nulls: 'last' })], {
          map: 'posts_score',
        }),
        constraints.index([sort(cols.userId, { direction: 'desc' })], { name: 'by_user' }),
      ],
      foreignKeys: [constraints.foreignKey(cols.userId, User.refs.id)],
    })),
    Listed: model('Listed', { fields: { id: int().id(), a: int(), b: int() } }).sql(
      ({ cols, constraints }) => {
        const sortedList: (ColumnRef | SortedColumnRef)[] = [
          cols.a,
          sort(cols.b, { direction: 'desc' }),
        ];
        const plainList: ColumnRef[] = [cols.a, cols.b];
        return {
          table: 'listed',
          indexes: [
            constraints.index(sortedList, { name: 'by_sorted_list' }),
            constraints.index(plainList, { name: 'by_plain_list' }),
            constraints.index([sort(cols.a, wideOrdering)], { name: 'by_wide_ordering' }),
            constraints.index(
              [cols.a, newestFirst ? sort(cols.b, { direction: 'desc' }) : cols.b],
              { name: 'by_either_order' },
            ),
          ],
        };
      },
    ),
    Comment: model('Comment', { fields: { id: int().id(), userId: int().column('user_id') } }).sql(
      ({ cols, constraints }) => ({
        table: 'comments',
        foreignKeys: [constraints.foreignKey(cols.userId, User.refs.id)],
      }),
    ),
  },
});

type PostIndex =
  (typeof contract)['storage']['namespaces']['public']['entries']['table']['posts']['indexes'][number];
type Prefixed<Prefix extends string> = Extract<PostIndex, { readonly prefix: Prefix }>;

describe('a TS-built index with sorted columns is typed as the emitted contract types it', () => {
  test('a plain and a sorted column, under a prefix of column names', () => {
    expectTypeOf<Prefixed<'posts_title_created_at_idx'>>().not.toBeAny();
    expectTypeOf<Prefixed<'posts_title_created_at_idx'>['columns']>().toEqualTypeOf<
      readonly ['title', { readonly name: 'created_at'; readonly direction: 'desc' }]
    >();
  });

  test('a nulls placement alone', () => {
    expectTypeOf<Prefixed<'by_title'>['columns']>().toEqualTypeOf<
      readonly [{ readonly name: 'title'; readonly nulls: 'first' }]
    >();
  });

  test('a direction and a nulls placement', () => {
    type Score = Extract<PostIndex, { readonly name: 'posts_score' }>;
    expectTypeOf<Score>().not.toBeAny();
    expectTypeOf<Score['columns']>().toEqualTypeOf<
      readonly [{ readonly name: 'score'; readonly direction: 'asc'; readonly nulls: 'last' }]
    >();
  });

  test('a sorted index on exactly a foreign key columns leaves no derived backing index', () => {
    expectTypeOf<Prefixed<'by_user'>['columns']>().toEqualTypeOf<
      readonly [{ readonly name: 'user_id'; readonly direction: 'desc' }]
    >();
    expectTypeOf<Prefixed<'posts_user_id_idx'>>().toBeNever();
  });

  test('a foreign key without a declared index has its derived backing index', () => {
    type CommentIndex =
      (typeof contract)['storage']['namespaces']['public']['entries']['table']['comments']['indexes'][number];
    expectTypeOf<
      Extract<CommentIndex, { readonly prefix: 'comments_user_id_idx' }>['columns']
    >().toEqualTypeOf<readonly ['user_id']>();
  });

  test('a column list that is not a tuple and may hold a sorted column is typed as index columns', () => {
    type ListedIndex =
      (typeof contract)['storage']['namespaces']['public']['entries']['table']['listed']['indexes'][number];
    type SortedList = Extract<ListedIndex, { readonly prefix: 'by_sorted_list' }>;
    expectTypeOf<SortedList>().not.toBeNever();
    expectTypeOf<SortedList['columns']>().toEqualTypeOf<readonly IndexColumn[]>();
    expectTypeOf<
      Extract<ListedIndex, { readonly prefix: 'by_plain_list' }>['columns']
    >().toEqualTypeOf<readonly string[]>();
  });

  test('a column that is plain or sorted keeps its plain form as the column name', () => {
    type ListedIndex =
      (typeof contract)['storage']['namespaces']['public']['entries']['table']['listed']['indexes'][number];
    type EitherOrder = Extract<ListedIndex, { readonly prefix: 'by_either_order' }>;
    expectTypeOf<EitherOrder>().not.toBeNever();
    expectTypeOf<EitherOrder['columns']>().toEqualTypeOf<
      readonly ['a', 'b' | { readonly name: 'b'; readonly direction: 'desc' }]
    >();
  });

  test('a sorted column whose ordering is not written as literals is typed as either ordering form', () => {
    type ListedIndex =
      (typeof contract)['storage']['namespaces']['public']['entries']['table']['listed']['indexes'][number];
    expectTypeOf<
      Extract<ListedIndex, { readonly prefix: 'by_wide_ordering' }>['columns']
    >().toEqualTypeOf<
      readonly [
        | {
            readonly name: 'a';
            readonly direction: 'asc' | 'desc';
            readonly nulls?: 'first' | 'last';
          }
        | {
            readonly name: 'a';
            readonly direction?: 'asc' | 'desc';
            readonly nulls: 'first' | 'last';
          },
      ]
    >();
  });
});
