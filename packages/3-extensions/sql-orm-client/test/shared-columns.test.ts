import type { AnyQueryAst } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { createCollectionFor } from './collection-fixtures';
import { isSelectAst } from './helpers';

function columnsOf(ast: AnyQueryAst | undefined) {
  if (ast === undefined || !isSelectAst(ast)) throw new Error('Expected a select');
  return ast.projection;
}

describe('the columns of a read', () => {
  it('are one list for every read of all columns of a model', async () => {
    const { collection, runtime } = createCollectionFor('User');
    runtime.setNextResults([[], []]);
    await collection.first({ id: 1 });
    await collection
      .where((user) => user.email.eq('a@example.com'))
      .limit(5)
      .all();
    const [first, second] = runtime.executions.map(({ plan }) => columnsOf(plan.ast));

    expect(first?.map(({ alias }) => alias)).toEqual([
      'address',
      'email',
      'id',
      'invited_by_id',
      'name',
    ]);
    expect(second).toBe(first);
  });

  it('are not kept for a selection, because an application can make any number of them', async () => {
    const { collection, runtime } = createCollectionFor('User');
    runtime.setNextResults([[], []]);
    await collection.select('id').all();
    await collection.select('id').all();
    const [first, second] = runtime.executions.map(({ plan }) => columnsOf(plan.ast));

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });
});
