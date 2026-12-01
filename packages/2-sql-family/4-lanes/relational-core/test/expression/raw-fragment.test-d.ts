import { assertType, expectTypeOf, test } from 'vitest';
import {
  createRawSql,
  type Expression,
  type RawSqlFragment,
  type RawSqlInterpolation,
  type ScopeField,
} from '../../src/exports/expression';

const sql = createRawSql({ inferCodec: () => 'test/int' });

test('unfinished templates and composition helpers produce embeddable fragments', () => {
  const fragments: RawSqlFragment[] = [
    sql`WHERE id = ${1}`,
    sql.fragment`AND active = ${true}`,
    sql.join([1, 2], ', ', '(', ')'),
    sql.raw('ORDER BY id'),
    sql.empty,
  ];
  for (const fragment of fragments) {
    assertType<RawSqlInterpolation>(fragment);
    sql`SELECT id FROM users ${fragment}`.returns('test/int');
  }
});

test('a clause does not declare a scalar result or an executable plan', () => {
  const fragment = sql.fragment`ORDER BY id`;
  expectTypeOf<typeof fragment>().not.toExtend<Expression<ScopeField>>();
  // @ts-expect-error A fragment has no scalar result declaration.
  fragment.returns('test/bool');
  // @ts-expect-error A fragment has no executable plan.
  fragment.build();
  // @ts-expect-error An untyped fragment is not a scalar expression AST.
  fragment.buildAst();
  // @ts-expect-error Arbitrary objects cannot claim fragment identity.
  assertType<RawSqlFragment>({});
});
