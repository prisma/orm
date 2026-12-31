import { describe, expect, it } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { firstRead } from './first-read-rows-fixtures';
import { done, type Row, statement } from './query-statement-fixtures';
import { collect } from './statement-fixtures';

describe('a new result from the iterator of another one', () => {
  const four = (): Row[] => [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  const queried = () => statement({ ids: [1, 2, 3, 4] }).result;
  const kinds: ReadonlyArray<readonly [string, () => AsyncIterableResult<Row>]> = [
    ['a statement', queried],
    ['mapped rows', () => mapRows(queried(), (row) => row)],
    ['rows opened on the first read', () => firstRead(four)],
    ['rows with assertCanRead', () => firstRead(four, { assertCanRead: () => undefined })],
    ['rows with open', () => firstRead(four, { open: async () => undefined })],
    ['rows with open around a statement', () => firstRead(queried, { open: async () => 1 })],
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
    const { result, trace } = statement();
    const iterator = result[Symbol.asyncIterator]();

    for await (const _row of new AsyncIterableResult(
      iterator as AsyncGenerator<Row, void, unknown>,
    ))
      break;

    expect(trace).toContain('ended stopped 1');
  });
});
