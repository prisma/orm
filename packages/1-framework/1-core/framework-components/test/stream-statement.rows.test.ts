import { describe, expect, it } from 'vitest';
import { AsyncIterableResult } from '../src/execution/async-iterable-result';
import { streamStatement } from '../src/execution/run-with-middleware';
import type { RuntimeMiddleware } from '../src/execution/runtime-middleware';
import {
  collect,
  contextFields,
  exec,
  type MockExec,
  queryStatement,
  yieldRows,
} from './statement-fixtures';

const done = { done: true, value: undefined } as const;

type Row = { readonly id: number };

function traced(options: { readonly closeError?: Error; readonly onRow?: () => void } = {}) {
  const trace: string[] = [];
  const middleware: RuntimeMiddleware<MockExec> = {
    name: 'trace',
    async activityStarted() {
      trace.push('started');
    },
    async onRow(row) {
      trace.push(`onRow ${row['id']}`);
      options.onRow?.();
    },
    async activityEnded(_activity, result) {
      if (result.kind === 'statement' && result.returns === 'rows') {
        trace.push(`ended ${result.outcome} ${result.rowCount}`);
      }
    },
  };
  const driver = (): AsyncIterable<Row> => {
    let id = 0;
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: { id: ++id } }),
        return: async () => {
          trace.push('closed');
          if (options.closeError) throw options.closeError;
          return done;
        },
      }),
    };
  };
  return { trace, rows: queryStatement([middleware], driver), middleware };
}

describe('the rows of streamStatement', () => {
  it('start the statement on the first read, not before', async () => {
    const { rows, trace } = traced();
    const iterator = rows[Symbol.asyncIterator]();
    await iterator.return?.();
    expect(await iterator.next()).toEqual(done);
    expect(trace).toEqual([]);
  });

  it('run a statement for each iterator', async () => {
    const { middleware, trace } = traced();
    const rows = queryStatement([middleware], () => yieldRows([{ id: 1 }]));

    expect([await collect(rows), await collect(rows)]).toEqual([[{ id: 1 }], [{ id: 1 }]]);
    expect(trace.filter((event) => event === 'started')).toHaveLength(2);
  });

  it('queue return() behind a next() that is still running', async () => {
    const { rows, trace } = traced();
    const iterator = rows[Symbol.asyncIterator]();

    const results = await Promise.all([iterator.next(), iterator.return?.(), iterator.next()]);

    expect(results).toEqual([{ done: false, value: { id: 1 } }, done, done]);
    expect(trace).toEqual(['started', 'onRow 1', 'closed', 'ended stopped 1']);
  });

  it('report the error of onRow, not the one that closing raises', async () => {
    const refused = new Error('refused');
    const { rows, trace } = traced({
      closeError: new Error('close failed'),
      onRow: () => {
        throw refused;
      },
    });

    await expect(collect(rows)).rejects.toBe(refused);
    expect(trace).toEqual(['started', 'onRow 1', 'closed', 'ended failed 0']);
  });

  it('report an error that closing raises when the caller stops, as a failed statement', async () => {
    const closeError = new Error('close failed');
    const { rows, trace } = traced({ closeError });

    await expect(
      (async () => {
        for await (const _row of rows) break;
      })(),
    ).rejects.toBe(closeError);
    expect(trace).toEqual(['started', 'onRow 1', 'closed', 'ended failed 1']);
  });

  it('let the body see an error the caller throws in', async () => {
    const failure = new Error('caller failed');
    let seen: unknown;
    const { middleware, trace } = traced();
    const iterator = streamStatement(
      { middleware: [middleware], plan: exec, context: contextFields(), parent: undefined },
      async function* () {
        try {
          yield { id: 1 };
        } catch (error) {
          seen = error;
          throw error;
        }
      },
    )[Symbol.asyncIterator]();
    await iterator.next();

    await expect(iterator.throw?.(failure)).rejects.toBe(failure);

    expect(seen).toBe(failure);
    expect(trace).toEqual(['started', 'ended stopped 0']);
  });

  it('are read whole by an awaited result', async () => {
    const { middleware, trace } = traced();
    async function* rows() {
      yield* queryStatement([middleware], () => yieldRows([{ id: 1 }, { id: 2 }]));
    }

    expect(await new AsyncIterableResult(rows())).toEqual([{ id: 1 }, { id: 2 }]);
    expect(trace).toEqual(['started', 'onRow 1', 'onRow 2', 'ended succeeded 2']);
  });
});
