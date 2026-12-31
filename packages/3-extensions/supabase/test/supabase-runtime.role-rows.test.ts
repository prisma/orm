import { mapRows } from '@internal/framework-components/runtime';
import type { SqlExecuteRequest } from '@internal/sql-relational-core/ast';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecordingDriver, createTestSetup, stubPlan } from './supabase-runtime-fixtures';

type Row = Record<string, unknown>;

interface Options {
  readonly rows?: readonly Row[];
  /** What the driver fails with after its rows. */
  readonly failure?: Error;
  readonly closeError?: Error;
  /** What the `activityEnded` hook of the middleware throws. */
  readonly endError?: Error;
  readonly openError?: Error;
  readonly releaseError?: Error;
}

/** Rows read as a role. The trace holds, in order, what happens to its session and its statement. */
function setup(options: Options = {}) {
  const trace: string[] = [];
  const driver = createRecordingDriver();
  const { connection } = driver;
  connection.execute = vi.fn(async ({ sql, params }: SqlExecuteRequest) => {
    if (sql.startsWith('SELECT')) trace.push(`set ${params?.[0]}`);
    else trace.push(sql);
    if (options.openError) throw options.openError;
    return { affectedRows: 0 };
  });
  const closeRows = () => {
    trace.push('rows closed');
    if (options.closeError) throw options.closeError;
  };
  connection.query = vi.fn(async function* () {
    trace.push('sent');
    let open = true;
    try {
      yield* options.rows ?? [{ id: 1 }, { id: 2 }];
      open = false;
      if (options.failure) throw options.failure;
    } finally {
      if (open) closeRows();
    }
  });
  connection.release = vi.fn(async () => {
    trace.push('released');
    if (options.releaseError) throw options.releaseError;
  });
  connection.destroy = vi.fn(async (reason: unknown) => {
    trace.push(`destroyed: ${reason instanceof Error ? reason.message : reason}`);
  });
  const middleware: SqlMiddleware = {
    name: 'trace',
    familyId: 'sql',
    async activityEnded(_activity, result) {
      trace.push(`ended ${result.outcome}`);
      if (options.endError) throw options.endError;
    },
  };
  const { runtime } = createTestSetup({ driver, middleware: [middleware] });
  const rows = runtime.forRole({ role: 'authenticated' }).query<Row>(stubPlan());
  return { trace, rows, runtime };
}

const loop = async (rows: AsyncIterable<Row>) => {
  const read: Row[] = [];
  for await (const row of rows) read.push(row);
  return read;
};

const readers = [
  ['awaited', async (rows: ReturnType<typeof setup>['rows']) => await rows],
  ['looped over', loop],
] as const;

const opened = ['set role', 'set request.jwt.claims', 'sent'];
const reset = ['RESET ALL', 'RESET ROLE', 'released'];
const done = { done: true, value: undefined };
const row = (id: number) => ({ done: false, value: { id } });

const iteratorOf = (rows: AsyncIterable<Row>) => {
  const iterator = rows[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => iterator.return?.(),
    throw: async (error: unknown) => iterator.throw?.(error),
  };
};

afterEach(() => vi.restoreAllMocks());

describe.each(readers)('rows of a role, %s', (_name, read) => {
  it('are followed by the release of their session', async () => {
    const { rows, trace } = setup();

    expect(trace).toEqual([]);
    expect(await read(rows)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(trace).toEqual([...opened, 'ended succeeded', ...reset]);
  });

  it.each([
    ['the driver fails', { failure: new Error('driver failed') }, 'driver failed'],
    [
      'a hook fails when the statement has ended',
      { endError: new Error('hook failed') },
      'hook failed',
    ],
  ])('destroy their session when %s', async (_case, options, message) => {
    const { rows, trace } = setup(options);

    await expect(read(rows)).rejects.toThrow(message);
    expect(trace.slice(opened.length + 1)).toEqual([`destroyed: ${message}`]);
  });

  it('release their session when a function that maps them throws', async () => {
    const { rows, trace } = setup();
    const mapped = mapRows(rows, ({ id }) => {
      if (id === 2) throw new Error('mapping failed');
      return { id };
    });

    await expect(read(mapped)).rejects.toThrow('mapping failed');
    expect(trace).toEqual([...opened, 'rows closed', 'ended stopped', ...reset]);
  });

  it('destroy their session when a function that maps them throws and closing them fails too', async () => {
    const { rows, trace } = setup({ closeError: new Error('close failed') });
    const mapped = mapRows(rows, () => {
      throw new Error('mapping failed');
    });

    await expect(read(mapped)).rejects.toThrow('mapping failed');
    expect(trace).toEqual([...opened, 'rows closed', 'ended failed', 'destroyed: close failed']);
  });

  it('reject when no session can be opened, without sending the query', async () => {
    const { rows, trace } = setup({ openError: new Error('no role') });

    await expect(read(rows)).rejects.toThrow('no role');
    expect(trace).toEqual(['set role', 'destroyed: no role']);
  });

  it('are given although their session could not be released, which destroys it', async () => {
    const { rows, trace } = setup({ releaseError: new Error('release failed') });

    expect(await read(rows)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(trace.slice(-2)).toEqual(['released', 'destroyed: release failed']);
  });
});

describe('rows of a role, read one by one', () => {
  it('open no session when the caller stops before the first', async () => {
    for (const stop of ['return', 'throw'] as const) {
      const { rows, trace } = setup();
      const iterator = iteratorOf(rows);

      await iterator[stop](new Error('caller')).catch(() => undefined);

      expect([await iterator.next(), trace]).toEqual([done, []]);
    }
  });

  it('release their session once when the caller stops', async () => {
    const { rows, trace } = setup();
    const iterator = iteratorOf(rows);

    expect(await iterator.next()).toEqual(row(1));
    expect(await iterator.return()).toEqual(done);
    expect(await iterator.return()).toEqual(done);
    expect(await iterator.next()).toEqual(done);

    expect(trace).toEqual([...opened, 'rows closed', 'ended stopped', ...reset]);
  });

  it('destroy their session when closing the rows fails', async () => {
    const { rows, trace } = setup({ closeError: new Error('close failed') });
    const iterator = iteratorOf(rows);
    await iterator.next();

    await expect(iterator.return()).rejects.toThrow('close failed');

    expect(trace.slice(opened.length)).toEqual([
      'rows closed',
      'ended failed',
      'destroyed: close failed',
    ]);
  });

  it('destroy their session with the error that the caller throws in', async () => {
    const { rows, trace } = setup();
    const iterator = iteratorOf(rows);
    await iterator.next();

    await expect(iterator.throw(new Error('caller'))).rejects.toThrow('caller');
    expect(await iterator.next()).toEqual(done);

    expect(trace.slice(opened.length)).toEqual([
      'rows closed',
      'ended stopped',
      'destroyed: caller',
    ]);
  });

  it('answer overlapping calls in order, on one session', async () => {
    const { rows, trace } = setup();
    const iterator = iteratorOf(rows);

    expect(
      await Promise.all([iterator.next(), iterator.next(), iterator.next(), iterator.return()]),
    ).toEqual([row(1), row(2), done, done]);

    expect(trace).toEqual([...opened, 'ended succeeded', ...reset]);
  });

  it('release a session that was still being opened when the caller stopped', async () => {
    const { rows, trace } = setup();
    const iterator = iteratorOf(rows);

    expect(await Promise.all([iterator.next(), iterator.return()])).toEqual([row(1), done]);

    expect(trace).toEqual([...opened, 'rows closed', 'ended stopped', ...reset]);
  });
});
