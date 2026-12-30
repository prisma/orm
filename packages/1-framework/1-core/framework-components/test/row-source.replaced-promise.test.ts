import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';
import type { ActivityContext, ParamRefMutator } from '../src/execution/runtime-middleware';
import { StatementRows } from '../src/execution/statement-rows';
import { done, statement } from './row-source-fixtures';
import { collect, contextFields, exec, type MockExec } from './statement-fixtures';

describe('when a library has replaced the global Promise', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  type Rows = AsyncIterableResult<{ readonly id: number }>;
  const waiting = (): Rows =>
    new AsyncIterableResult(
      new StatementRows<MockExec, ParamRefMutator, ActivityContext, { readonly id: number }>({
        begin: () => ({ middleware: [], plan: exec, context: contextFields(), parent: undefined }),
        open: (run) =>
          run.openRows(
            exec,
            () => [{ id: 1 }, { id: 2 }],
            async (row) => ({ id: Number(row['id']) }),
          ),
      }),
    );
  const mapped = (rows: Rows) => mapRows(rows, ({ id }) => ({ id }));
  const layers: ReadonlyArray<readonly [string, () => Rows]> = [
    ['a statement', waiting],
    ['mapped rows', () => mapped(mapped(waiting()))],
    ['rows opened on the first read', () => mapped(rowsOnFirstRead(waiting))],
    [
      'rows with assertCanRead',
      () => mapped(rowsOnFirstRead(waiting, { assertCanRead: () => undefined })),
    ],
    ['rows with open', () => mapped(rowsOnFirstRead(waiting, { open: async () => undefined }))],
  ];

  describe.each(layers)('%s whose reading waits', (_name, make) => {
    beforeEach(() => {
      // The promises of bluebird and some others have a method `done`.
      vi.stubGlobal(
        'Promise',
        class extends Promise<unknown> {
          done() {}
        },
      );
    });

    it('gives rows, not promises, awaited and looped over', async () => {
      expect({ awaited: await make().toArray(), looped: await collect(make()) }).toEqual({
        awaited: [{ id: 1 }, { id: 2 }],
        looped: [{ id: 1 }, { id: 2 }],
      });
    });

    it('gives them to reads that overlap', async () => {
      const iterator = make()[Symbol.asyncIterator]();

      expect(await Promise.all([iterator.next(), iterator.next(), iterator.next()])).toEqual([
        { done: false, value: { id: 1 } },
        { done: false, value: { id: 2 } },
        done,
      ]);
    });
  });
});
