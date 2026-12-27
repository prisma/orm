import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Entry, Graph } from '../../src/statement-graph/graph';
import { State } from '../../src/statement-graph/state';
import { createCollectionFor } from '../collection-fixtures';
import { getTestContract, statedCapabilities, withCapabilities } from '../helpers';

const capabilitiesOf = {
  ...statedCapabilities,
  /** As on SQLite: rows with other fields need a statement each. */
  withoutDefaultInInsert: statedCapabilities.returning.filter(
    (capability) => capability !== 'db.defaultInInsert',
  ),
};

type Contracts = keyof typeof capabilitiesOf;

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const row = { ...ada, invited_by_id: null, address: null };

function usersWithRuntime(capabilities: Contracts) {
  const contract: Contract<SqlStorage> = withCapabilities(getTestContract(), [
    ...capabilitiesOf[capabilities],
    'conn.interactiveTransactions',
  ]);
  const { collection, runtime } = createCollectionFor('User', contract);
  const scope = Object.assign(runtime, {
    transaction: (run: (tx: unknown) => unknown) => run(runtime),
  });
  scope.setNextResults([[row], [row], [row]]);
  return { collection, runtime };
}

const usersOn = (capabilities: Contracts) => usersWithRuntime(capabilities).collection;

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

/** How many turns of the microtask queue pass before each statement of a call is sent, and before the call ends. */
async function turnsOf(call: (users: Users) => PromiseLike<unknown>, capabilities: Contracts) {
  const { collection, runtime } = usersWithRuntime(capabilities);
  const turns: string[] = [];
  let turn = 0;
  let ended = false;
  for (const method of ['query', 'execute'] as const) {
    const send = runtime[method];
    vi.spyOn(runtime, method).mockImplementation((...args: Parameters<typeof send>) => {
      turns.push(`sent in turn ${turn}`);
      return Reflect.apply(send, runtime, args);
    });
  }
  const work = Promise.resolve(call(collection)).then(() => {
    turns.push(`ended in turn ${turn}`);
    ended = true;
  });
  for (; !ended && turn < 1000; turn++) await undefined;
  await work;
  return turns;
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

/** Of calls that start together, for example in one `Promise.all` on a transaction, the one that waits fewer turns is sent first. */
describe('a call whose states are not made', () => {
  const bea = { id: 2, name: 'Bea', email: 'bea@example.com', invitedById: 1 };
  const byName = (users: Users) => users.where({ name: 'Ada' });

  it.each<[string, (users: Users) => PromiseLike<unknown>]>([
    ['create()', (users) => users.create(ada)],
    ['createAll()', (users) => users.createAll([ada])],
    ['createAll() of rows with other fields', (users) => users.createAll([ada, bea])],
    ['createAndCount()', (users) => users.createAndCount([ada])],
    ['createAndCount() of rows with other fields', (users) => users.createAndCount([ada, bea])],
    ['upsert()', (users) => users.upsert({ create: ada, update: { name: 'Bea' } })],
    ['updateFirst()', (users) => users.where({ id: 1 }).updateFirst({ name: 'Bea' })],
    ['updateAll()', (users) => byName(users).updateAll({ name: 'Bea' })],
    ['updateAndCount()', (users) => byName(users).updateAndCount({ name: 'Bea' })],
    ['deleteFirst()', (users) => users.where({ id: 1 }).deleteFirst()],
    ['deleteAll()', (users) => byName(users).deleteAll()],
    ['deleteAndCount()', (users) => byName(users).deleteAndCount()],
  ])('sends its statements and ends as late as with them: %s', async (name, call) => {
    const turns = await turnsOf(call, 'withoutDefaultInInsert');
    vi.spyOn(Graph.prototype, 'addLone').mockReturnValue(undefined);

    expect(turns).toEqual(await turnsOf(call, 'withoutDefaultInInsert'));
    expect(turns).toHaveLength(name.endsWith('other fields') ? 3 : 2);
  });
});
