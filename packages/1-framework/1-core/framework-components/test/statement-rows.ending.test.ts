import { describe, expect, it } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import type { ActivityContext, ParamRefMutator } from '../src/execution/runtime-middleware';
import { StatementRows } from '../src/execution/statement-rows';
import { collect, contextFields, exec, type MockExec } from './statement-fixtures';

interface Failures {
  readonly ended?: Error;
  readonly closed?: Error;
  readonly closing?: Error;
  readonly reading?: Error;
}

/** Two rows, whose parts fail as told, and what happened to them. */
function failing(failures: Failures) {
  const trace: string[] = [];
  let read = 0;
  const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, unknown>({
    begin: () => ({
      middleware: [
        {
          name: 'trace',
          async activityEnded(_activity, result) {
            trace.push(`activity ${result.outcome}`);
          },
        },
      ],
      plan: exec,
      context: contextFields(),
      parent: undefined,
    }),
    open: (run) =>
      run.openRows(
        exec,
        () => ({
          [Symbol.asyncIterator]: () => ({
            next: async () => {
              read++;
              if (read === 2 && failures.reading) throw failures.reading;
              return read > 2 ? { done: true, value: undefined } : { done: false, value: {} };
            },
            return: async () => {
              if (failures.closing) throw failures.closing;
              return { done: true, value: undefined };
            },
          }),
        }),
        (row) => row,
      ),
    ended: (outcome) => {
      trace.push(`ended ${outcome}`);
      if (failures.ended) throw failures.ended;
    },
    closed: () => {
      trace.push('closed');
      if (failures.closed) throw failures.closed;
    },
  });
  return { rows, trace };
}

const ended = new Error('ended failed');
const closed = new Error('closed failed');
const closing = new Error('closing failed');
const reading = new Error('reading failed');

describe('a statement whose body throws while it ends', () => {
  it('still ends its activity once, as failed, and reports the error', async () => {
    const { rows, trace } = failing({ ended });

    await expect(collect(rows)).rejects.toBe(ended);

    expect(trace).toEqual(['ended succeeded', 'activity failed', 'closed']);
  });

  it('reports the error when the caller stops', async () => {
    const { rows, trace } = failing({ ended });
    await rows.next();

    await expect(rows.return()).rejects.toBe(ended);

    expect(trace).toEqual(['ended stopped', 'activity failed', 'closed']);
  });

  it('reports the error of `closed` after the activity ended', async () => {
    const { rows, trace } = failing({ closed });

    await expect(collect(rows)).rejects.toBe(closed);

    expect(trace).toEqual(['ended succeeded', 'activity succeeded', 'closed']);
  });

  it.each([
    ['reading', { reading, ended, closed }, reading],
    ['closing the rows', { closing, ended, closed }, closing],
    ['ended', { ended, closed }, ended],
  ])('reports the first error, which came from %s', async (_name, failures, first) => {
    const { rows, trace } = failing(failures);
    const read = async () => {
      await rows.next();
      if ('reading' in failures) await rows.next();
      await rows.return();
    };

    await expect(read()).rejects.toBe(first);

    expect(trace.slice(1)).toEqual(['activity failed', 'closed']);
  });
});

describe('an error that the caller throws into the rows', () => {
  const thrown = new Error('caller failed');

  it.each([
    ['mapped', true],
    ['not mapped', false],
  ])('comes back when ending them fails too: %s', async (_name, mapped) => {
    const { rows, trace } = failing({ closing, ended, closed });
    const iterator = mapped
      ? mapRows(new AsyncIterableResult(rows), (row) => row)[Symbol.asyncIterator]()
      : rows;
    await iterator.next();

    await expect(iterator.throw?.(thrown)).rejects.toBe(thrown);

    expect(trace).toEqual(['ended failed', 'activity failed', 'closed']);
  });
});
