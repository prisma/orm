import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Entry, Graph } from '../../src/statement-graph/graph';
import { State } from '../../src/statement-graph/state';
import { createCollectionFor } from '../collection-fixtures';
import { getTestContract, statedCapabilities, withCapabilities } from '../helpers';

type Contracts = keyof typeof statedCapabilities;

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const row = { ...ada, invited_by_id: null, address: null };

function usersOn(capabilities: Contracts) {
  const contract: Contract<SqlStorage> = withCapabilities(getTestContract(), [
    ...statedCapabilities[capabilities],
    'conn.interactiveTransactions',
  ]);
  const { collection, runtime } = createCollectionFor('User', contract);
  const scope = Object.assign(runtime, {
    transaction: (run: (tx: unknown) => unknown) => run(runtime),
  });
  scope.setNextResults([[row], [row], [row]]);
  return collection;
}

type Users = ReturnType<typeof usersOn>;

/** The steps that the runner went through for one call, with the states of their tables where the graph made them. */
async function stepsRunBy(call: (users: Users) => PromiseLike<unknown>, capabilities: Contracts) {
  const ran: string[][] = [];
  const entriesToRun = Graph.prototype.entriesToRun;
  vi.spyOn(Graph.prototype, 'entriesToRun').mockImplementation(function (this: Graph) {
    const entries: readonly Entry[] = entriesToRun.call(this);
    ran.push(entries.map(({ node }) => node.constructor.name));
    return entries;
  });
  await call(usersOn(capabilities));
  return ran;
}

afterEach(() => vi.restoreAllMocks());

/** Nothing else fails when a builder asks a graph for its states too early: the call stays correct and only costs more. */
describe('the states of the tables that a call writes', () => {
  it.each<[string, string, (users: Users) => PromiseLike<unknown>]>([
    ['create()', 'Insert', (users) => users.create(ada)],
    ['create() with select', 'Insert', (users) => users.select('name').create(ada)],
    ['createAll() with one statement', 'Insert', (users) => users.createAll([ada])],
    ['createAndCount()', 'Insert', (users) => users.createAndCount([ada])],
    [
      'updateFirst() by a unique key',
      'Update',
      (users) => users.where({ id: 1 }).updateFirst({ name: 'Bea' }),
    ],
    ['updateAll()', 'Update', (users) => users.where({ name: 'Ada' }).updateAll({ name: 'Bea' })],
    [
      'updateAndCount()',
      'Update',
      (users) => users.where({ name: 'Ada' }).updateAndCount({ name: 'Bea' }),
    ],
  ])('are not made for %s', async (_name, step, call) => {
    expect(await stepsRunBy(call, 'returning')).toEqual([[step]]);
  });

  it.each<[string, Contracts, (users: Users) => PromiseLike<unknown>]>([
    ['create() with include', 'returning', (users) => users.include('posts').create(ada)],
    ['create() on a filtered collection', 'returning', (users) => users.where(ada).create(ada)],
    [
      'updateFirst() without a unique key',
      'returning',
      (users) => users.where({ name: 'Ada' }).updateFirst({ name: 'Bea' }),
    ],
    ['create() without RETURNING', 'withoutReturning', (users) => users.create(ada)],
  ])('are made for %s, which takes more than one step', async (_name, capabilities, call) => {
    const [steps] = await stepsRunBy(call, capabilities);

    expect(steps).toContain(State.name);
  });
});
