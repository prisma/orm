import type { Expression } from '@internal/sql-relational-core/expression';
import type { BooleanCodecType, Functions } from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
import type { FieldProxy } from '../../src/expression';
import type { QueryContext, Scope } from '../../src/scope';

type CT = {
  'pg/int4@1': { input: number; output: number; traits: readonly ['equality', 'order'] };
  'pg/text@1': { input: string; output: string; traits: readonly ['equality', 'textual'] };
  'pg/bool@1': { input: boolean; output: boolean; traits: readonly ['equality'] };
};

type BoolExpr = Expression<BooleanCodecType>;

type PostColumns = {
  id: { codecId: 'pg/int4@1'; nullable: false };
  name: { codecId: 'pg/text@1'; nullable: false };
  tags: { codecId: 'pg/text@1'; nullable: false; many: true };
};
type PostScope = Scope & {
  topLevel: PostColumns;
  namespaces: { Post: PostColumns };
};

type QC = QueryContext & {
  codecTypes: CT;
  capabilities: Record<string, Record<string, boolean>>;
  queryOperationTypes: Record<string, never>;
  resolvedColumnOutputTypes: Record<string, never>;
};

declare const f: FieldProxy<PostScope>;
declare const fns: Functions<QC>;

declare const p: {
  ids: Expression<{ codecId: 'pg/int4@1'; nullable: false; many: true; elementNullable: false }>;
  maybeIds: Expression<{ codecId: 'pg/int4@1'; nullable: true; many: true; elementNullable: true }>;
  names: Expression<{ codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: false }>;
  id: Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
  tag: Expression<{ codecId: 'pg/text@1'; nullable: false }>;
};

test('in and notIn take a list parameter of the left operand codec', () => {
  expectTypeOf(fns.in(f.id, p.ids)).toEqualTypeOf<BoolExpr>();
  expectTypeOf(fns.notIn(f.id, p.ids)).toEqualTypeOf<BoolExpr>();
  expectTypeOf(fns.in(f.id, p.maybeIds)).toEqualTypeOf<BoolExpr>();
});

test('in takes a list column as its right operand', () => {
  expectTypeOf(fns.in(p.tag, f.tags)).toEqualTypeOf<BoolExpr>();
  expectTypeOf(fns.notIn(f.name, f.tags)).toEqualTypeOf<BoolExpr>();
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

test('in refuses a list on the left', () => {
  // @ts-expect-error -- a list parameter cannot be the value tested for membership
  fns.in(p.ids, p.ids);
  // @ts-expect-error -- a list column cannot be the value tested for membership
  fns.in(f.tags, p.names);
});
