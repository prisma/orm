import { activitySource } from '@internal/sql-runtime';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { withReturningCapability } from './collection-fixtures';
import {
  createMockRuntime,
  getTestContext,
  type MockRuntime,
  stubActivitySource,
  withCapabilities,
} from './helpers';

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const grace = { id: 2, name: 'Grace', email: 'grace@example.com' };
const adaRow = { ...ada, invited_by_id: null, address: null };
const graceRow = { ...grace, invited_by_id: null, address: null };

function usersOn(transactions: boolean, without: readonly string[] = []) {
  const base = createMockRuntime();
  const settled: string[] = [];
  const withTransaction = {
    ...base,
    async transaction<R>(fn: (tx: MockRuntime) => PromiseLike<R>): Promise<R> {
      try {
        const result = await fn(base);
        settled.push('committed');
        return result;
      } catch (error) {
        settled.push('rolled back');
        throw error;
      }
    },
  };
  const runtime = transactions
    ? { ...withTransaction, [activitySource]: stubActivitySource(withTransaction) }
    : base;
  const contract = withReturningCapability();
  const context = {
    ...getTestContext(),
    contract: withCapabilities(
      contract,
      contract.requiredCapabilities.filter((key) => !without.includes(key)),
    ) as typeof contract,
  };
  const users = new Collection({ runtime, context }, 'User', { namespaceId: 'public' });
  return { users, base, settled };
}

function outsideFilter(method: string, rows: string) {
  return expect.objectContaining({
    code: 'ORM.ARGUMENT_INVALID',
    message: `${method} on model "User" would write ${rows} outside the collection's filter, so it wrote nothing`,
    meta: expect.objectContaining({ method, model: 'User', problem: 'row-outside-filter' }),
  });
}

describe('a write through a filtered collection', () => {
  it('create() writes a row inside the filter, checks it in the same transaction and returns it', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[adaRow], [{ id: 1 }]]);

    const created = await users.where({ name: 'Ada' }).create(ada);

    expect({ created, settled, statements: base.executions.length }).toEqual({
      created: expect.objectContaining({ id: 1, name: 'Ada' }),
      settled: ['committed'],
      statements: 2,
    });
  });

  it('create() of a row outside the filter throws and rolls back', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[graceRow], []]);

    await expect(users.where({ name: 'Ada' }).create(grace)).rejects.toThrow(
      outsideFilter('create()', 'the row'),
    );
    expect(settled).toEqual(['rolled back']);
  });

  it('createAll() throws when some of its rows are outside the filter, and rolls them all back', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[adaRow, graceRow], [{ id: 1 }]]);

    await expect(users.where({ name: 'Ada' }).createAll([ada, grace])).rejects.toThrow(
      outsideFilter('createAll()', '1 of the 2 rows'),
    );
    expect(settled).toEqual(['rolled back']);
  });

  it('createAndCount() checks its rows too', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[{ id: 2 }], []]);

    await expect(users.where({ name: 'Ada' }).createAndCount([grace])).rejects.toThrow(
      outsideFilter('createAndCount()', 'the row'),
    );
    expect(settled).toEqual(['rolled back']);
  });

  it('upsert() honors the filter, checking the row it inserted or updated', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[], [adaRow], [{ email: ada.email }]]);

    const upserted = await users
      .where({ name: 'Ada' })
      .upsert({ create: ada, update: { name: 'Ada' }, conflictOn: ['email'] });

    expect({ upserted, settled }).toEqual({
      upserted: expect.objectContaining({ id: 1 }),
      settled: ['committed'],
    });
  });

  it('upsert() of a row outside the filter throws and rolls back', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[], [graceRow], []]);

    await expect(
      users
        .where({ name: 'Ada' })
        .upsert({ create: grace, update: { name: 'Grace' }, conflictOn: ['email'] }),
    ).rejects.toThrow(outsideFilter('upsert()', 'the row'));
    expect(settled).toEqual(['rolled back']);
  });

  it('upsert() refuses to update an existing row outside the filter, before it writes', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[{ email: grace.email }], []]);

    await expect(
      users.where({ name: 'Ada' }).upsert({
        create: { ...grace, name: 'Ada' },
        update: { name: 'Ada' },
        conflictOn: ['email'],
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Give conflict values of a row inside the filter, or call upsert() on the collection without the filter.',
          },
        ],
        meta: expect.objectContaining({ problem: 'existing-row-outside-filter' }),
      }),
    );
    expect({ settled, statements: base.executions.length }).toEqual({
      settled: ['rolled back'],
      statements: 2,
    });
  });

  it('is refused on a contract that does not require conn.interactiveTransactions, before any statement', async () => {
    const { users, base } = usersOn(true, ['conn.interactiveTransactions']);

    await expect(users.where({ name: 'Ada' }).create(ada)).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.CAPABILITY_MISSING',
        message:
          '`create()` through a filtered collection on model "User" is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. It writes the rows, then reads them back with the filter in the same transaction, and rolls the write back when a row is outside the filter. To enable it, add `conn.interactiveTransactions` to your contract\'s required capabilities.',
        meta: { capability: 'conn.interactiveTransactions', method: 'create()', model: 'User' },
      }),
    );
    expect(base.executions).toEqual([]);
  });

  it('skipping conflicting rows is refused without db.returning, which tells inserted rows from skipped ones', async () => {
    const { users, base } = usersOn(true, ['db.returning']);
    const filtered = users.where({ name: 'Ada' });

    await expect(filtered.createAndCount([ada], { onConflict: 'skip' })).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: { method: 'createAndCount()', model: 'User', reason: 'skipped-rows-unknown' },
      }),
    );
    expect(base.executions).toEqual([]);
  });

  it('is refused on a queryable that cannot open a transaction, before any statement', async () => {
    const { users, base } = usersOn(false);

    await expect(users.where({ name: 'Ada' }).create(ada)).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: expect.objectContaining({ reason: 'no-transaction' }),
      }),
    );
    expect(base.executions).toEqual([]);
  });

  it('a write through an unfiltered collection runs one statement, as before', async () => {
    const { users, base, settled } = usersOn(true);
    base.setNextResults([[adaRow]]);

    await users.create(ada);

    expect({ settled, statements: base.executions.length }).toEqual({ settled: [], statements: 1 });
  });
});

describe('a create or upsert after a limit, offset, cursor or distinct selection', () => {
  const writes = {
    'create()': (users: ReturnType<typeof usersOn>['users']) => users.create(ada),
    'createAll()': (users: ReturnType<typeof usersOn>['users']) => users.createAll([ada]),
    'createAndCount()': (users: ReturnType<typeof usersOn>['users']) => users.createAndCount([ada]),
    'upsert()': (users: ReturnType<typeof usersOn>['users']) =>
      users.upsert({ create: ada, update: {}, conflictOn: ['id'] }),
  } as const;

  it.each(Object.keys(writes) as (keyof typeof writes)[])(
    '%s is refused, since none of them says which row to write',
    async (method) => {
      const { users, base } = usersOn(true);
      const write = writes[method];
      const chains: (typeof users)[] = [
        users.limit(1),
        users.orderBy((user) => user.id.asc()).offset(1),
        users.orderBy((user) => user.id.asc()).cursor({ id: 1 }),
        users.distinct('name'),
        users.orderBy((user) => user.name.asc()).distinctOn('name'),
      ] as never;
      for (const chain of chains) {
        await expect((async () => write(chain))()).rejects.toThrow(
          expect.objectContaining({
            code: 'ORM.ARGUMENT_INVALID',
            message: expect.stringContaining(
              `Cannot ${method.slice(0, -2)} User: the collection has`,
            ),
          }),
        );
      }
      expect(base.executions).toEqual([]);
    },
  );

  it('accepts an order, which changes nothing about the row a create writes', async () => {
    const { users, base } = usersOn(true);
    base.setNextResults([[adaRow]]);

    await expect(users.orderBy((user) => user.id.asc()).create(ada)).resolves.toEqual(
      expect.objectContaining({ id: 1 }),
    );
  });
});
