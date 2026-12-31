import { queryStatement } from '@internal/framework-components/runtime';
import { BufferedRows, type SqlQueryResult } from '@internal/sql-relational-core/ast';
import { activitySource, withTransaction } from '@internal/sql-runtime';
import { isOnCallStack } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseRuntimeImpl } from '../src/runtime/supabase-runtime';
import { createRecordingDriver, createTestSetup, stubPlan } from './supabase-runtime-fixtures';

declare module '@internal/framework-components/runtime' {
  interface ClientActivityRegistry {
    'buffered-rows-call': { result: unknown };
  }
}

type RoleScope = ReturnType<SupabaseRuntimeImpl['forRole']>;
type Read = (rows: AsyncIterable<unknown> & PromiseLike<unknown>) => Promise<unknown>;

const ways: ReadonlyArray<
  readonly [string, (role: RoleScope, read: Read, runtime: SupabaseRuntimeImpl) => Promise<unknown>]
> = [
  ['a role query', (role, read) => read(role.query(stubPlan()))],
  [
    'a prepared statement',
    async (role, read, runtime) => {
      const statement = await runtime.prepare({}, () => stubPlan());
      return read(statement.query(role, {}));
    },
  ],
  [
    'a role session',
    async (role, read) => {
      const session = await role.connection();
      await read(session.query(stubPlan()));
      await session.release();
    },
  ],
  ['a role transaction', (role, read) => withTransaction(role, (tx) => read(tx.query(stubPlan())))],
  [
    'an activity handle',
    async (role, read) => {
      const contentHash = async () => 'hash';
      const handle = await role[activitySource].startActivity({
        kind: 'buffered-rows-call',
        contentHash,
      });
      await read(handle.query(stubPlan()));
      await handle.end({ outcome: 'stopped' });
    },
  ],
];

const readers: readonly [awaited: readonly [string, Read], loop: readonly [string, Read]] = [
  ['awaited', async (rows) => await rows],
  [
    'looped over',
    async (rows) => {
      for await (const _row of rows);
    },
  ],
];

/** The prototype of the framework's reader for the rows of a statement, to spy on its `next()`. Its class isn't exported, so it is taken from a result. */
const statementRows: { next(): unknown } = Object.getPrototypeOf(
  Reflect.get(
    queryStatement({
      begin: () => Promise.reject(new Error('not read')) as never,
      open: () => Promise.reject(new Error('not read')),
    }),
    'generator',
  ),
);

describe.each(readers)('rows that are %s', (_reader, read) => {
  it.each(ways)('are taken from the driver as a whole through %s', async (_way, way) => {
    const driver = createRecordingDriver();
    const { connection } = driver;
    const readAs: string[] = [];
    const fetchAll = async (): Promise<SqlQueryResult> => {
      readAs.push(isOnCallStack('fetchWholeResult') ? 'as a whole' : 'one by one');
      return { columns: ['id'], rows: [[1]] };
    };
    const query = () => new BufferedRows(fetchAll);
    Object.assign(connection, { query });
    Object.assign(connection.transaction, { query });
    const { runtime } = createTestSetup({ driver });

    await way(runtime.forRole({ role: 'authenticated' }), read, runtime);

    expect(readAs).toEqual(['as a whole']);
  });
});

it.each(ways)(
  'rows that are awaited are never asked for one by one through %s',
  async (_way, way) => {
    const readOne = vi.spyOn(statementRows, 'next');
    try {
      const { runtime } = createTestSetup();
      const role = runtime.forRole({ role: 'authenticated' });
      await way(role, async (rows) => await rows, runtime);
      expect(readOne).not.toHaveBeenCalled();

      const [, loop] = readers[1];
      await way(role, loop, runtime);
      expect(readOne).toHaveBeenCalled();
    } finally {
      readOne.mockRestore();
    }
  },
);
