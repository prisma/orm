import {
  ColumnRef,
  collectOrderedParamRefs,
  DefaultValueExpr,
  InsertOnConflict,
  ParamRef,
} from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { batchInsertStatements } from '../../src/statement-graph/insert-batches';
import { insertInto } from './statements';

describe('insert parameter batches', () => {
  it('keeps rows in input order and counts DEFAULT as no parameter', () => {
    const ast = insertInto('users', [{ id: 1 }, { id: 2 }, { id: 3 }]).withRows([
      { id: ParamRef.of(1), name: ParamRef.of('Ada') },
      { id: ParamRef.of(2), name: new DefaultValueExpr() },
      { id: ParamRef.of(3), name: ParamRef.of('Grace') },
    ]);

    const batches = batchInsertStatements(ast, 3);

    expect(batches.map((batch) => collectOrderedParamRefs(batch).map(boundValue))).toEqual([
      [1, 'Ada', 2],
      [3, 'Grace'],
    ]);
    expect(batches.flatMap((batch) => batch.rows)).toEqual(ast.rows);
  });

  it('reserves conflict parameters in every physical statement', () => {
    const ast = insertInto('users', [{ id: 1 }, { id: 2 }, { id: 3 }]).withOnConflict(
      InsertOnConflict.on([ColumnRef.of('users', 'id')]).doUpdateSet({
        name: ParamRef.of('updated'),
      }),
    );

    const batches = batchInsertStatements(ast, 3);

    expect(batches.map((batch) => collectOrderedParamRefs(batch).map(boundValue))).toEqual([
      [1, 2, 'updated'],
      [3, 'updated'],
    ]);
  });

  it('reserves one parameter per shared payload column and excludes replaced row values', () => {
    const ast = insertInto('posts', [
      { id: 1, user_id: 90 },
      { id: 2, user_id: 91 },
      { id: 3, user_id: 92 },
    ]);
    const payload = ParamRef.of(7);
    const batches = batchInsertStatements(ast, 3, new Set(['user_id'])).map((batch) =>
      batch.withRows(batch.rows.map((row) => ({ ...row, user_id: payload }))),
    );

    expect(batches.map((batch) => collectOrderedParamRefs(batch).map(boundValue))).toEqual([
      [1, 7, 2],
      [3, 7],
    ]);
  });

  it('deduplicates parameter identities shared between rows', () => {
    const shared = ParamRef.of('same');
    const ast = insertInto('users', [{ name: 'a' }]).withRows([
      { name: shared },
      { name: shared },
      { name: shared },
    ]);

    expect(batchInsertStatements(ast, 1)).toEqual([ast]);
  });

  it('rejects a row that cannot fit before producing any executable batch', () => {
    const ast = insertInto('users', [{ id: 1, name: 'Ada', email: 'ada@example.com' }]);

    expect(() => batchInsertStatements(ast, 2)).toThrow(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
    );
  });

  it('preserves one statement when the adapter has no declared limit', () => {
    const ast = insertInto('users', [{ id: 1 }, { id: 2 }]);

    expect(batchInsertStatements(ast, undefined)).toEqual([ast]);
  });
});

function boundValue(ref: ReturnType<typeof collectOrderedParamRefs>[number]): unknown {
  if (ref.kind !== 'param-ref') throw new Error('Expected a bound parameter');
  return ref.value;
}
