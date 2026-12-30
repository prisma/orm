import { describe, expect, it } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';
import { consumedError, done, type Row, statementRows } from './row-source-fixtures';
import { collect } from './statement-fixtures';

describe('StatementRows from which two results are made', () => {
  const refusedToSecond = {
    ...consumedError,
    details: { consumedBy: 'otherResultOfStatementRows' },
    message: expect.stringContaining(
      'a StatementRows that another AsyncIterableResult has already started to read',
    ),
    why: expect.stringContaining('through only one result'),
    nextActions: [{ kind: 'edit-file', label: expect.stringContaining('only one result') }],
  };
  const itself = (result: AsyncIterableResult<Row>) => result;
  const mapped = (result: AsyncIterableResult<Row>) => mapRows(result, (row) => row);
  const layered = (result: AsyncIterableResult<Row>) => rowsOnFirstRead(() => result);
  const next = async (result: AsyncIterableResult<Row>) => result[Symbol.asyncIterator]().next();

  describe.each([
    ['directly', itself],
    ['with mapRows', mapped],
    ['with rowsOnFirstRead', layered],
  ])('%s', (_layer, layer) => {
    it.each<[string, (result: AsyncIterableResult<Row>) => Promise<unknown>, boolean]>([
      ['is asked for its first row', next, false],
      ['got its first row', next, true],
      ['is awaited', (result) => result.toArray(), false],
      ['was awaited', (result) => result.toArray(), true],
      ['was looped over', collect, true],
    ])('refuse every read of the second while or after the first %s', async (_n, read, wait) => {
      const { rows, trace } = statementRows();
      const first = layer(new AsyncIterableResult(rows));
      const second = layer(new AsyncIterableResult(rows));

      const reading = read(first);
      if (wait) await reading;

      await expect(collect(second)).rejects.toMatchObject(refusedToSecond);
      await expect(layer(new AsyncIterableResult(rows)).toArray()).rejects.toMatchObject(
        refusedToSecond,
      );
      await reading;
      expect(trace.filter((event) => event === 'begin')).toHaveLength(1);
    });
  });

  it('give the first every row, also when the second is read in between', async () => {
    const { rows } = statementRows();
    const first = new AsyncIterableResult(rows);
    const read: Row[] = [];

    for await (const row of first) {
      read.push(row);
      await expect(new AsyncIterableResult(rows).toArray()).rejects.toMatchObject(consumedError);
    }

    expect(read).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });
});

describe('a new result from the iterator of another one', () => {
  const four = (): Row[] => [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  const queried = () => new AsyncIterableResult(statementRows({ ids: [1, 2, 3, 4] }).rows);
  const kinds: ReadonlyArray<readonly [string, () => AsyncIterableResult<Row>]> = [
    ['a statement', queried],
    ['mapped rows', () => mapRows(queried(), (row) => row)],
    ['rows opened on the first read', () => rowsOnFirstRead(four)],
    ['rows with assertCanRead', () => rowsOnFirstRead(four, { assertCanRead: () => undefined })],
    ['rows with open', () => rowsOnFirstRead(four, { open: async () => undefined })],
    ['rows with open around a statement', () => rowsOnFirstRead(queried, { open: async () => 1 })],
  ];

  describe.each(kinds)('that gives %s', (_kind, make) => {
    const iterator = () => make()[Symbol.asyncIterator]() as AsyncGenerator<Row, void, unknown>;

    it('has every row, looped over and awaited', async () => {
      expect({
        looped: await collect(new AsyncIterableResult(iterator())),
        awaited: await new AsyncIterableResult(iterator()).toArray(),
      }).toEqual({ looped: four(), awaited: four() });
    });

    it('has the rows that were not read by hand before', async () => {
      const rows = iterator();
      await rows.next();

      expect(await new AsyncIterableResult(rows).toArray()).toEqual(four().slice(1));
    });

    it('shares the rows with a second one, so that none is lost or given twice', async () => {
      const rows = iterator();
      const read = await Promise.all([
        collect(new AsyncIterableResult(rows)),
        collect(new AsyncIterableResult(rows)),
      ]);

      expect(read.flat().sort((a, b) => a.id - b.id)).toEqual(four());
      expect(read.every((part) => part.length > 0)).toBe(true);
    });

    it('closes the rows when its loop stops', async () => {
      const rows = iterator();
      for await (const _value of new AsyncIterableResult(rows)) break;

      expect(await rows.next()).toEqual(done);
    });
  });

  it('closes the statement when its loop stops', async () => {
    const { rows, trace } = statementRows();
    const iterator = new AsyncIterableResult(rows)[Symbol.asyncIterator]();

    for await (const _row of new AsyncIterableResult(
      iterator as AsyncGenerator<Row, void, unknown>,
    ))
      break;

    expect(trace).toContain('ended stopped 1');
  });
});
