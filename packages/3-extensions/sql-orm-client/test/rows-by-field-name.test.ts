import postgresAdapter from '@internal/adapter-postgres/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import type { SqlDriver, SqlTransaction } from '@internal/sql-relational-core/ast';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import {
  type ActivityHandle,
  activitySource,
  createSqlExecutionStack,
  type RuntimeQueryable,
  SqlRuntimeBase,
  startActivityOn,
  withTransaction,
} from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { orm } from '../src/orm';
import { getTestContext } from './helpers';

const copies = vi.hoisted(() => ({ made: 0 }));

vi.mock('../src/collection-runtime', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/collection-runtime')>();
  return {
    ...original,
    createStorageRowMapper: (...args: Parameters<typeof original.createStorageRowMapper>) => {
      const mapRow = original.createStorageRowMapper(...args);
      return (row: Record<string, unknown>) => {
        copies.made += 1;
        return mapRow(row);
      };
    },
  };
});

class TestRuntime extends SqlRuntimeBase {}

const post = { id: 1, title: 'Hello', userId: 7, views: 0 };
const columns = ['id', 'title', 'user_id', 'views', 'embedding'];
const cells = ['1', 'Hello', '7', '0', null];

function runtimeWith(wholeAnswers: boolean) {
  const queryable = {
    query: async function* () {
      yield Object.fromEntries(columns.map((column, index) => [column, cells[index]])) as never;
    },
    ...(wholeAnswers ? { queryAll: async () => ({ columns, rows: [cells] }) } : {}),
    execute: async () => ({ affectedRows: 0 }),
  };
  const begin = async (): Promise<SqlTransaction> => ({
    ...queryable,
    commit: async () => undefined,
    rollback: async () => undefined,
    savepoint: begin,
  });
  const driver: SqlDriver = {
    ...queryable,
    connect: async () => undefined,
    close: async () => undefined,
    acquireConnection: async () => ({
      ...queryable,
      beginTransaction: begin,
      release: async () => undefined,
      destroy: async () => undefined,
    }),
  };
  const { adapter } = instantiateExecutionStack(
    createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter, extensions: [] }),
  );
  return new TestRuntime({
    context: getTestContext(),
    adapter,
    driver,
    verifyContractSignature: false,
  });
}

const postsOn = (runtime: RuntimeScope) =>
  orm({ context: getTestContext(), runtime }).public.Post.select('id', 'title', 'userId', 'views');
type Posts = ReturnType<typeof postsOn>;

async function looped(rows: AsyncIterable<unknown>): Promise<unknown[]> {
  const read: unknown[] = [];
  for await (const row of rows) read.push(row);
  return read;
}

const places: Record<
  string,
  (runtime: TestRuntime, read: (posts: Posts) => Promise<unknown>) => Promise<unknown>
> = {
  'the runtime': (runtime, read) => read(postsOn(runtime)),
  'a held connection': async (runtime, read) => {
    const connection = await runtime.connection();
    try {
      return await read(postsOn(connection));
    } finally {
      await connection.release();
    }
  },
  'a transaction': (runtime, read) => withTransaction(runtime, (tx) => read(postsOn(tx))),
  'a nested transaction': (runtime, read) =>
    withTransaction(runtime, (tx) => tx.transaction((nested) => read(postsOn(nested)))),
};

const reads: Record<string, (posts: Posts) => Promise<unknown>> = {
  'all(), awaited': async (posts) => await posts.all(),
  'all(), looped over': (posts) => looped(posts.all()),
  'first()': async (posts) => [await posts.first()],
};

afterEach(() => {
  copies.made = 0;
});

/** Nothing else fails when a read copies its rows after all: they are right, and only cost more. */
describe.each([true, false])('with a driver that answers all at once: %s', (wholeAnswers) => {
  describe.each(Object.entries(places))('on %s', (_place, on) => {
    it.each(Object.entries(reads))(
      '%s gives rows that were decoded under the names of the fields, not copied',
      async (_name, read) => {
        const runtime = runtimeWith(wholeAnswers);

        expect(await on(runtime, read)).toEqual([post]);
        expect(copies.made).toBe(0);
        await runtime.close();
      },
    );
  });
});

it('copies the rows of a read through something that wraps the runtime’s query', async () => {
  const runtime = runtimeWith(true);
  const wrapped = <K extends `${string}-${string}`>(
    handle: ActivityHandle<K>,
  ): ActivityHandle<K> => ({
    ...handle,
    query: (plan, options) => handle.query(plan, options),
  });
  const wrapper: RuntimeQueryable = Object.assign(Object.create(runtime), {
    [activitySource]: {
      planContentHash: () => Promise.resolve('hash'),
      startActivity: async (activity: never) => wrapped(await startActivityOn(runtime, activity)),
    },
  });

  expect(await postsOn(wrapper).all()).toEqual([post]);
  expect(copies.made).toBe(1);
  await runtime.close();
});
