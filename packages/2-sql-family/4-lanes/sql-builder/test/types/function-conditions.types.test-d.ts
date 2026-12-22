import type { Expression, ScopeField } from '@internal/sql-relational-core/expression';
import type {
  FunctionCondition,
  Functions,
  Subquery,
} from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
import type { QueryContext } from '../../src/scope';

type CT = {
  'pg/int4@1': { input: number; output: number; traits: readonly ['equality', 'order'] };
  'pg/bool@1': { input: boolean; output: boolean; traits: 'equality' | 'boolean' };
};

type QC = Omit<QueryContext, 'codecTypes'> & {
  codecTypes: CT;
  capabilities: readonly string[];
  queryOperationTypes: Record<string, never>;
  resolvedColumnOutputTypes: Record<string, never>;
};

declare const fns: Functions<QC>;
declare const id: Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
declare const maybeId: Expression<{ codecId: 'pg/int4@1'; nullable: true }>;
declare const rows: Subquery<Record<string, ScopeField>>;

test('the query builder conditions of eq, in and exists are function conditions', () => {
  expectTypeOf(fns.eq(id, 1)).toEqualTypeOf<FunctionCondition<CT, false>>();
  expectTypeOf(fns.eq(maybeId, 1)).toEqualTypeOf<FunctionCondition<CT, true>>();
  expectTypeOf(fns.eq(maybeId, null)).toEqualTypeOf<FunctionCondition<CT, false>>();
  expectTypeOf(fns.gt(id, 1)).toEqualTypeOf<FunctionCondition<CT, false>>();
  expectTypeOf(fns.in(id, [1, 2])).toEqualTypeOf<FunctionCondition<CT, false>>();
  expectTypeOf(fns.in(maybeId, [1, 2])).toEqualTypeOf<FunctionCondition<CT, true>>();
  expectTypeOf(fns.exists(rows)).toEqualTypeOf<FunctionCondition<CT, false>>();
  expectTypeOf(fns.notExists(rows)).toEqualTypeOf<FunctionCondition<CT, false>>();
});
