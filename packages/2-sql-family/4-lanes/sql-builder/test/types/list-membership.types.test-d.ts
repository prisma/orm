import type { CodecRef } from '@internal/framework-components/codec';
import type {
  Expression,
  ListScopeField,
  StorageColumnScopeField,
} from '@internal/sql-relational-core/expression';
import type { Functions, Subquery } from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
import type { FieldProxy } from '../../src/expression';
import type { ResolveRow } from '../../src/resolve';
import type { Expand, NullableScopeTable, QueryContext, Scope } from '../../src/scope';

type CT = {
  'pg/int4@1': { input: number; output: number; traits: readonly ['equality', 'order'] };
  'pg/text@1': { input: string; output: string; traits: readonly ['equality', 'textual'] };
  'pg/bool@1': { input: boolean; output: boolean; traits: 'equality' | 'boolean' };
};

type Condition<N extends boolean> = Expression<{ codecId: 'pg/bool@1'; nullable: N }>;

type PostColumns = {
  id: { codecId: 'pg/int4@1'; nullable: false };
  name: { codecId: 'pg/text@1'; nullable: false };
  tags: ListScopeField<'pg/text@1', false, false>;
};
type PostScope = Scope & {
  topLevel: PostColumns;
  namespaces: { Post: PostColumns };
};

type QC = Omit<QueryContext, 'codecTypes'> & {
  codecTypes: CT;
  capabilities: readonly string[];
  queryOperationTypes: Record<string, never>;
  resolvedColumnOutputTypes: Record<string, never>;
};

declare const f: FieldProxy<PostScope>;
declare const fns: Functions<QC>;

declare const p: {
  ids: Expression<{ codecId: 'pg/int4@1'; nullable: false; many: true; elementNullable: false }>;
  idsOrNulls: Expression<{
    codecId: 'pg/int4@1';
    nullable: false;
    many: true;
    elementNullable: true;
  }>;
  unstatedIds: Expression<{ codecId: 'pg/int4@1'; nullable: false; many: true }>;
  maybeIds: Expression<{ codecId: 'pg/int4@1'; nullable: true; many: true; elementNullable: true }>;
  names: Expression<{ codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: false }>;
  id: Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
  tag: Expression<{ codecId: 'pg/text@1'; nullable: false }>;
};

test('in and notIn take a list parameter of the left operand codec', () => {
  expectTypeOf(fns.in(f.id, p.ids)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.notIn(f.id, p.ids)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.in(f.id, p.maybeIds)).toEqualTypeOf<Condition<true>>();
  expectTypeOf(fns.in(f.id, p.idsOrNulls)).toEqualTypeOf<Condition<true>>();
  expectTypeOf(fns.notIn(f.id, p.idsOrNulls)).toEqualTypeOf<Condition<true>>();
  expectTypeOf(fns.in(f.id, p.unstatedIds)).toEqualTypeOf<Condition<true>>();
});

test('in takes a list column as its right operand', () => {
  expectTypeOf(fns.in(p.tag, f.tags)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.notIn(f.name, f.tags)).toEqualTypeOf<Condition<false>>();
});

test('in refuses a list of another element codec', () => {
  // @ts-expect-error -- the list holds text, the left operand is int4
  fns.in(f.id, p.names);
  // @ts-expect-error -- the list column holds text, the left operand is int4
  fns.notIn(f.id, f.tags);
});

test('in refuses a scalar parameter where a list is required', () => {
  // @ts-expect-error -- p.id is one value, not a list
  fns.in(f.id, p.id);
});

test('a scalar position refuses a list parameter', () => {
  // @ts-expect-error -- p.ids is a list, eq compares one value
  fns.eq(f.id, p.ids);
  // @ts-expect-error -- a fixed list holds single values, not lists
  fns.in(f.id, [p.ids]);
});

declare const idSubquery: Subquery<{ id: { codecId: 'pg/int4@1'; nullable: false } }>;

test('in refuses a list on the left in every form', () => {
  // @ts-expect-error -- a list parameter cannot be the value tested for membership
  fns.in(p.ids, p.ids);
  // @ts-expect-error -- a list column cannot be the value tested for membership
  fns.in(f.tags, p.names);
  // @ts-expect-error -- a list parameter on the left of a fixed list
  fns.in(p.ids, [1, 2]);
  // @ts-expect-error -- a list parameter on the left of a subquery
  fns.in(p.ids, idSubquery);
  // @ts-expect-error -- a list column on the left of a fixed list
  fns.notIn(f.tags, ['a']);
  expectTypeOf(fns.in(f.id, idSubquery)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.in(f.id, [1, p.id])).toEqualTypeOf<Condition<false>>();
});

test('a fixed list refuses an expression of another codec', () => {
  // @ts-expect-error -- p.tag is text, the left operand is int4
  fns.in(f.id, [p.tag]);
  // @ts-expect-error -- f.name is text, the left operand is int4
  fns.notIn(f.id, [1, f.name]);
});

test('a storage column whose contract entry has many is a list scope field', () => {
  type Column<Many> = { codecId: 'pg/text@1'; nullable: false; many: Many };
  expectTypeOf<StorageColumnScopeField<Column<{ elementNullable: false }>>>().toExtend<{
    many: true;
  }>();
  expectTypeOf<StorageColumnScopeField<Column<{ elementNullable: true }>>>().toExtend<{
    many: true;
  }>();
  expectTypeOf<StorageColumnScopeField<Column<false>>>().not.toHaveProperty('many');
});

test('eq and ne compare a list with a list of the same element codec or an array', () => {
  expectTypeOf(fns.eq(f.tags, ['a', 'b'])).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.eq(f.tags, f.tags)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.ne(f.tags, p.names)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.eq(f.tags, null)).toEqualTypeOf<Condition<false>>();
  expectTypeOf(fns.eq(f.id, 1)).toEqualTypeOf<Condition<false>>();
});

test('eq and ne refuse a list compared with one value or with a list of another codec', () => {
  // @ts-expect-error -- a list column compared with one text value
  fns.eq(f.tags, 'a');
  // @ts-expect-error -- an array of numbers for a text list
  fns.eq(f.tags, [1]);
  // @ts-expect-error -- an int4 list compared with a text list column
  fns.ne(f.tags, p.ids);
  // @ts-expect-error -- a scalar column compared with a list column
  fns.eq(f.name, f.tags);
});

test('ordered comparisons refuse a list', () => {
  // @ts-expect-error -- lists have no ordered comparison
  fns.gt(f.tags, ['a']);
});

test('eq compares a list column with a raw expression declared as a list', () => {
  const raw = fns.raw`ARRAY['a']`.returns({
    codecId: 'pg/text@1',
    many: { elementNullable: false },
  });
  expectTypeOf(raw).toEqualTypeOf<
    Expression<{ codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: false }>
  >();
  expectTypeOf(fns.eq(f.tags, raw)).toEqualTypeOf<Condition<false>>();
  // @ts-expect-error -- a raw expression declared as one value is not a list
  fns.eq(f.tags, fns.raw`'a'`.returns('pg/text@1'));
});

test('a list column made nullable by an outer join stays a list', () => {
  type Joined = NullableScopeTable<PostColumns>;
  expectTypeOf<Joined['tags']>().toExtend<{ codecId: 'pg/text@1'; nullable: true; many: true }>();
  expectTypeOf<Joined['name']>().not.toHaveProperty('many');
  type WithNulls = NullableScopeTable<{
    tags: { codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: true };
  }>;
  expectTypeOf<ResolveRow<WithNulls, CT>>().toEqualTypeOf<{ tags: (string | null)[] | null }>();
});

test('a field made nullable by an outer join keeps every key but its nullability', () => {
  type Joined = NullableScopeTable<{
    tags: ListScopeField<'pg/text@1', false, true> & { codec?: CodecRef };
    name: { codecId: 'pg/text@1'; nullable: false; codec?: CodecRef; input?: 'a' | 'b' };
  }>;
  expectTypeOf<Expand<Joined['tags']>>().toEqualTypeOf<{
    codecId: 'pg/text@1';
    nullable: true;
    many: true;
    elementNullable: true;
    codec?: CodecRef;
  }>();
  expectTypeOf<Expand<Joined['name']>>().toEqualTypeOf<{
    codecId: 'pg/text@1';
    nullable: true;
    codec?: CodecRef;
    input?: 'a' | 'b' | null;
  }>();
});

test('a field made nullable by an outer join keeps a required codec required', () => {
  type Joined = NullableScopeTable<{
    ids: ListScopeField<'pg/int4@1', false, false> & { codec: CodecRef };
  }>;
  expectTypeOf<Expand<Joined['ids']>>().toEqualTypeOf<{
    codecId: 'pg/int4@1';
    nullable: true;
    many: true;
    elementNullable: false;
    codec: CodecRef;
  }>();
});

test('a list field whose element nullability is not stated reads as elements that may be null', () => {
  type Row = ResolveRow<{ tags: { codecId: 'pg/text@1'; nullable: false; many: true } }, CT>;
  expectTypeOf<Row>().toEqualTypeOf<{ tags: (string | null)[] }>();
});

test('a list expression in a projection resolves to an array of the element output', () => {
  type Row = ResolveRow<
    {
      tags: ListScopeField<'pg/text@1', false, false>;
      maybeTags: ListScopeField<'pg/text@1', true, false>;
      withNulls: { codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: true };
      noNulls: { codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: false };
      name: { codecId: 'pg/text@1'; nullable: false };
    },
    CT
  >;
  expectTypeOf<Row>().toEqualTypeOf<{
    tags: string[];
    maybeTags: string[] | null;
    withNulls: (string | null)[];
    noNulls: string[];
    name: string;
  }>();
});

test('a list column carries its element nullability, so its elements resolve as the contract declares', () => {
  type Column<E extends boolean> = {
    codecId: 'pg/text@1';
    nullable: false;
    many: { readonly elementNullable: E };
  };
  type Row = ResolveRow<
    {
      withNulls: StorageColumnScopeField<Column<true>>;
      noNulls: StorageColumnScopeField<Column<false>>;
    },
    CT
  >;
  expectTypeOf<Row>().toEqualTypeOf<{ withNulls: (string | null)[]; noNulls: string[] }>();
});
