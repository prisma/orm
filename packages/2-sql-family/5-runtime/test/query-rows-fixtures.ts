import type {
  AsyncIterableResult,
  RuntimeExecuteOptions,
} from '@internal/framework-components/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import {
  RawQueryAst,
  type SqlDriver,
  type SqlExecuteRequest,
  type SqlQueryable,
  type SqlQueryResult,
} from '@internal/sql-relational-core/ast';
import { planFromAst, type SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { type Mock, vi } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { createSqlExecutionStack } from '../src/sql-context';
import { type Runtime, withTransaction } from '../src/sql-runtime';
import { testCall } from './client-activity-kinds';
import { defineTestCodec, directTestCodec } from './test-codec';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContext,
  createTestContract,
  createTestRuntime,
  createTestTargetDescriptor,
} from './utils';

const contract = createTestContract({ storageHash: 'query-rows' });

/** How the driver hands over its rows: one by one from `query()`, or all of them from `queryAll()`. */
export type Answer = 'one by one' | 'all at once';

export const answers: readonly Answer[] = ['one by one', 'all at once'];

/** `events` as the trace shows them for `answer`: a driver that answers all at once neither hands over single rows nor is closed. */
export function traceFor(answer: Answer, events: readonly string[]): readonly string[] {
  return answer === 'one by one'
    ? events
    : events.filter((event) => !event.startsWith('driver ') && event !== 'closed');
}

export interface QueryRowsOptions {
  /** `'one by one'` unless given. `ids` and `beforeRow` work in both; `closeError` only concerns rows that come one by one. */
  readonly answer?: Answer;
  /** The ids the driver answers with. */
  readonly ids?: readonly number[];
  /** Runs before the driver hands over a row, or its end. */
  readonly beforeRow?: (id: number | undefined) => Promise<void> | void;
  readonly closeError?: Error;
  /** The id whose decoding fails. */
  readonly undecodable?: number;
  /** Whether the codec of `id` waits. */
  readonly waits?: boolean;
  readonly onRow?: (id: unknown) => Promise<void> | void;
  readonly onEnded?: () => Promise<void>;
  readonly onQuery?: NonNullable<SqlMiddleware['intercept']>['onQuery'];
  /** Replaces the driver's `queryAll()`. Without it, only a driver that answers `'all at once'` has one. */
  readonly queryAll?: SqlQueryable['queryAll'];
  /** Leaves `onRow` out of the middleware, so that no record has to be made. */
  readonly withoutOnRow?: boolean;
}

export type Row = { id: unknown };
export type Query = (options?: RuntimeExecuteOptions) => AsyncIterableResult<Row>;

export async function loop(rows: AsyncIterable<Row>): Promise<Row[]> {
  const read: Row[] = [];
  for await (const row of rows) read.push(row);
  return read;
}

export const readers: ReadonlyArray<
  readonly [string, (rows: AsyncIterableResult<Row>) => PromiseLike<Row[]>]
> = [
  ['awaited', (rows) => rows.toArray()],
  ['looped over', loop],
];

export const iteratorOf = (rows: AsyncIterable<Row>) => {
  const iterator = rows[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => iterator.return?.(),
    throw: async (error: unknown) => iterator.throw?.(error),
  };
};

/** A runtime whose driver, codec and middleware write what they do, in order, to `trace`. */
export function queryRowsSetup(options: QueryRowsOptions = {}) {
  const trace: string[] = [];
  const ids = options.ids ?? [1, 2, 3];

  const answer = (_request: SqlExecuteRequest) => {
    trace.push('sent');
    let index = 0;
    let open = true;
    const iterator = {
      next: async () => {
        const id = ids[index++];
        open = false;
        await options.beforeRow?.(id);
        if (id === undefined) return { done: true, value: undefined };
        open = true;
        trace.push(`driver ${id}`);
        return { done: false, value: { id } };
      },
      // Like an async generator, it ignores return() once its rows have ended or failed.
      return: async () => {
        if (!open) return { done: true, value: undefined };
        open = false;
        trace.push('closed');
        if (options.closeError) throw options.closeError;
        return { done: true, value: undefined };
      },
    };
    return { [Symbol.asyncIterator]: () => iterator };
  };
  const answerAll = async (): Promise<SqlQueryResult> => {
    trace.push('sent');
    for (const id of ids) await options.beforeRow?.(id);
    await options.beforeRow?.(undefined);
    return { columns: ['id'], rows: ids.map((id) => [id]) };
  };
  const implementation =
    options.queryAll ?? (options.answer === 'all at once' ? answerAll : undefined);
  const queryAll = implementation && vi.fn(implementation);
  const queryable = {
    query: vi.fn().mockImplementation(answer),
    ...(queryAll ? { queryAll } : {}),
    execute: vi.fn().mockResolvedValue({ affectedRows: 0 }),
  };
  const transaction = {
    ...queryable,
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    savepoint: vi.fn().mockRejectedValue(new Error('savepoint is not stubbed')),
  };
  const driver: SqlDriver = {
    ...queryable,
    connect: vi.fn().mockResolvedValue(undefined),
    acquireConnection: vi.fn().mockResolvedValue({
      ...queryable,
      beginTransaction: vi.fn().mockResolvedValue(transaction),
      release: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn().mockResolvedValue(undefined),
    }),
    close: vi.fn().mockImplementation(async () => {
      trace.push('driver closed');
    }),
  };

  const fromWire = (id: unknown): unknown => {
    trace.push(`decode ${id}`);
    if (id === options.undecodable) throw new Error(`cannot decode ${id}`);
    return id;
  };
  const codec = options.waits
    ? defineTestCodec({
        typeId: 'test/traced@1',
        toWire: (value: unknown) => value,
        fromWire: async (id: unknown) => fromWire(id),
        toDataTypeValue: () => null,
        fromDataTypeValue: (value) => value.value,
      })
    : directTestCodec('test/traced@1', { fromWire });

  const middleware: SqlMiddleware = {
    name: 'trace',
    familyId: 'sql',
    ...(options.onQuery ? { intercept: { onQuery: options.onQuery } } : {}),
    ...(options.withoutOnRow
      ? {}
      : {
          onRow: async (row) => {
            trace.push(`onRow ${row['id']}`);
            await options.onRow?.(row['id']);
          },
        }),
    async activityEnded(activity, result) {
      if (activity.kind !== 'statement') return;
      trace.push(
        result.kind === 'statement' && result.returns === 'rows'
          ? `ended ${result.outcome} ${result.rowCount} ${result.source}`
          : 'ended',
      );
      await options.onEnded?.();
    },
  };

  const stubAdapter = createStubAdapter();
  const adapter = { ...stubAdapter, __codecs: [...stubAdapter.__codecs, codec] };
  const stack = createSqlExecutionStack({
    target: createTestTargetDescriptor(),
    adapter: createTestAdapterDescriptor(adapter),
    extensions: [],
  });
  const stackInstance = instantiateExecutionStack(stack);
  const runtimeOptions = {
    context: createTestContext(contract, adapter),
    adapter: stackInstance.adapter,
    driver,
    verifyContractSignature: false as const,
    middleware: [middleware],
  };
  const runtime = createTestRuntime({ ...runtimeOptions, stackInstance });
  const plan: SqlQueryPlan<Row> = planFromAst(
    RawQueryAst.rows(['select id from t'], {
      id: { codecId: 'test/traced@1', nullable: false },
    }),
    contract,
  );
  const query: Mock = queryable.query;
  return { runtime, runtimeOptions, plan, trace, query, queryAll: queryAll as Mock | undefined };
}

export type QueryRowsSetup = ReturnType<typeof queryRowsSetup>;

type Way = <T>(setup: QueryRowsSetup, use: (query: Query) => Promise<T>) => Promise<T>;

async function prepare({ runtime, plan }: QueryRowsSetup) {
  return runtime.prepare({}, () => plan);
}

async function withConnection<T>(
  runtime: Runtime,
  use: (connection: Awaited<ReturnType<Runtime['connection']>>) => Promise<T>,
): Promise<T> {
  const connection = await runtime.connection();
  try {
    return await use(connection);
  } finally {
    await connection.release();
  }
}

/** Every way to run a query. */
export const ways: ReadonlyArray<readonly [name: string, way: Way]> = [
  ['the runtime', ({ runtime, plan }, use) => use((options) => runtime.query(plan, options))],
  [
    'a held connection',
    ({ runtime, plan }, use) =>
      withConnection(runtime, (connection) => use((options) => connection.query(plan, options))),
  ],
  [
    'a transaction on a held connection',
    ({ runtime, plan }, use) =>
      withConnection(runtime, async (connection) => {
        const transaction = await connection.transaction();
        try {
          return await use((options) => transaction.query(plan, options));
        } finally {
          await transaction.rollback();
        }
      }),
  ],
  [
    'withTransaction',
    ({ runtime, plan }, use) =>
      withTransaction(runtime, (tx) => use((options) => tx.query(plan, options))),
  ],
  [
    'an activity handle',
    async ({ runtime, plan }, use) => {
      const handle = await startActivityOn(runtime, testCall);
      try {
        return await use((options) => handle.query(plan, options));
      } finally {
        await handle.end({ outcome: 'stopped' });
      }
    },
  ],
  [
    'an activity handle in withTransaction',
    ({ runtime, plan }, use) =>
      withTransaction(runtime, async (tx) => {
        const handle = await startActivityOn(tx, testCall);
        try {
          return await use((options) => handle.query(plan, options));
        } finally {
          await handle.end({ outcome: 'stopped' });
        }
      }),
  ],
  [
    'a prepared statement',
    async (setup, use) => {
      const statement = await prepare(setup);
      return use((options) => statement.query(setup.runtime, {}, options));
    },
  ],
  [
    'a prepared statement in withTransaction',
    async (setup, use) => {
      const statement = await prepare(setup);
      return withTransaction(setup.runtime, (tx) =>
        use((options) => statement.query(tx, {}, options)),
      );
    },
  ],
];
