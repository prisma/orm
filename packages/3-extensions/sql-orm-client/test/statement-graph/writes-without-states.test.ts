import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Entry, Graph } from '../../src/statement-graph/graph';
import { State } from '../../src/statement-graph/state';
import { createCollectionFor } from '../collection-fixtures';
import { getTestContract, statedCapabilities, withCapabilities } from '../helpers';
import { addInsertOrUpdateWithStates } from './add-insert-or-update-with-states';

const capabilitiesOf = {
  ...statedCapabilities,
  /** As on SQLite, where rows that do not set the same fields need a statement each. */
  withoutDefaultInInsert: statedCapabilities.returning.filter(
    (capability) => capability !== 'db.defaultInInsert',
  ),
};

type CapabilitySetName = keyof typeof capabilitiesOf;

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const row = { ...ada, invited_by_id: null, address: null };

function usersWithRuntime(capabilities: CapabilitySetName) {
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

const usersOn = (capabilities: CapabilitySetName) => usersWithRuntime(capabilities).collection;

type Users = ReturnType<typeof usersOn>;

/** The class names of the nodes, each time the runner asks a graph for them. `State` is among them unless the `State` nodes were left out. */
async function namesOfNodesRunBy(
  call: (users: Users) => PromiseLike<unknown>,
  capabilities: CapabilitySetName,
) {
  const ran: string[][] = [];
  const entriesWithoutAddingStates = Graph.prototype.entriesWithoutAddingStates;
  vi.spyOn(Graph.prototype, 'entriesWithoutAddingStates').mockImplementation(function (
    this: Graph,
  ) {
    const entries: readonly Entry[] = entriesWithoutAddingStates.call(this);
    ran.push(entries.map(({ node }) => node.constructor.name));
    return entries;
  });
  await call(usersOn(capabilities));
  return ran;
}

/** Tells in which turn of the microtask queue each statement of a call is sent, and in which one the call ends. */
async function turnsOfSendsAndEnd(
  call: (users: Users) => PromiseLike<unknown>,
  capabilities: CapabilitySetName,
) {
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

/** When some code makes a graph add `State` nodes that nobody needs, a call stays correct and only costs more. `skipped-steps-cases.ts` misses this as long as one case of an operation still leaves its `State` nodes out, so these tests look at each call by itself. */
describe('the State nodes of a write', () => {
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
  ])('are left out for %s', async (_name, node, call) => {
    expect(await namesOfNodesRunBy(call, 'returning')).toEqual([[node]]);
  });

  it.each<[string, CapabilitySetName, (users: Users) => PromiseLike<unknown>]>([
    ['create() with include', 'returning', (users) => users.include('posts').create(ada)],
    ['create() on a filtered collection', 'returning', (users) => users.where(ada).create(ada)],
    [
      'updateFirst() without a unique key',
      'returning',
      (users) => users.where({ name: 'Ada' }).updateFirst({ name: 'Bea' }),
    ],
    ['create() without RETURNING', 'withoutReturning', (users) => users.create(ada)],
  ])(
    'are in the graph for %s, which takes more than one node',
    async (_name, capabilities, call) => {
      const [nodes] = await namesOfNodesRunBy(call, capabilities);

      expect(nodes).toContain(State.name);
    },
  );
});

/** Of calls that start together, for example in one `Promise.all` on a transaction, the one that waits fewer turns is sent first. */
describe('the turn in which a write sends its statements and ends', () => {
  const bea = { id: 2, name: 'Bea', email: 'bea@example.com', invitedById: 1 };
  const byName = (users: Users) => users.where({ name: 'Ada' });

  it.each<[string, (users: Users) => PromiseLike<unknown>]>([
    ['create()', (users) => users.create(ada)],
    ['createAll()', (users) => users.createAll([ada])],
    ['createAll() of rows that set different fields', (users) => users.createAll([ada, bea])],
    ['createAndCount()', (users) => users.createAndCount([ada])],
    [
      'createAndCount() of rows that set different fields',
      (users) => users.createAndCount([ada, bea]),
    ],
    ['upsert()', (users) => users.upsert({ create: ada, update: { name: 'Bea' } })],
    ['updateFirst()', (users) => users.where({ id: 1 }).updateFirst({ name: 'Bea' })],
    ['updateAll()', (users) => byName(users).updateAll({ name: 'Bea' })],
    ['updateAndCount()', (users) => byName(users).updateAndCount({ name: 'Bea' })],
    ['deleteFirst()', (users) => users.where({ id: 1 }).deleteFirst()],
    ['deleteAll()', (users) => byName(users).deleteAll()],
    ['deleteAndCount()', (users) => byName(users).deleteAndCount()],
  ])('is the same whether State nodes are left out or not: %s', async (name, call) => {
    const turns = await turnsOfSendsAndEnd(call, 'withoutDefaultInInsert');
    vi.spyOn(Graph.prototype, 'addPlainInsert').mockImplementation(addInsertOrUpdateWithStates);
    vi.spyOn(Graph.prototype, 'addUpdate').mockImplementation(addInsertOrUpdateWithStates);

    expect(turns).toEqual(await turnsOfSendsAndEnd(call, 'withoutDefaultInInsert'));
    expect(turns).toHaveLength(name.endsWith('different fields') ? 3 : 2);
  });
});
