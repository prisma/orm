import type { AnyQueryAst } from '@internal/sql-relational-core/ast';
import { isSharedColumns } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { returningProjection } from '../src/mutation-statements';
import { createCollectionFor, withReturningCapability } from './collection-fixtures';
import { buildStiPolyContract, isSelectAst, tablesForTable } from './helpers';

function columnsOf(ast: AnyQueryAst | undefined) {
  if (ast === undefined || !isSelectAst(ast)) throw new Error('Expected a select');
  return ast.projection;
}

function returnedBy(ast: AnyQueryAst | undefined) {
  if (ast === undefined || !('returning' in ast)) throw new Error('Expected a write');
  return ast.returning;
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
    // Only for such a list are the SQL text and the decoder made once.
    expect(first && isSharedColumns(first)).toBe(true);
  });

  it('are not kept for a selection, because an application can make any number of them', async () => {
    const { collection, runtime } = createCollectionFor('User');
    runtime.setNextResults([[], []]);
    await collection.select('id').all();
    await collection.select('id').all();
    const [first, second] = runtime.executions.map(({ plan }) => columnsOf(plan.ast));

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(first && isSharedColumns(first)).toBe(false);
  });
});

describe('the columns a write returns', () => {
  it('are one list for every write that returns all columns of a model', async () => {
    const { collection, runtime } = createCollectionFor('User', withReturningCapability());
    const stored = { id: 1, name: 'Alice', email: 'a@example.com' };
    runtime.setNextResults([[stored], [stored], [stored]]);
    await collection.create({ id: 1, name: 'Alice', email: 'a@example.com' });
    await collection.create({ id: 2, name: 'Bob', email: 'b@example.com' });
    await collection.where({ id: 1 }).updateFirst({ name: 'Carol' });
    const [first, ...others] = runtime.executions.map(({ plan }) => returnedBy(plan.ast));

    expect(first?.map(({ alias }) => alias)).toEqual([
      'address',
      'email',
      'id',
      'invited_by_id',
      'name',
    ]);
    expect(others).toHaveLength(2);
    for (const other of others) expect(other).toBe(first);
    expect(first && isSharedColumns(first)).toBe(true);
  });

  it('are a list for each model, also when a model and its variants are stored in one table', () => {
    const contract = buildStiPolyContract();
    const users = tablesForTable(contract, 'users').root;
    const ofVariants = (model: string) =>
      returningProjection(contract, model, users, undefined)
        .map(({ alias }) => alias)
        .filter((column) => column === 'role' || column === 'plan');

    expect(['User', 'Admin', 'Regular'].map((model) => ofVariants(model).sort())).toEqual([
      ['plan', 'role'],
      ['role'],
      ['plan'],
    ]);
  });
});
