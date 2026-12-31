import { describe, expect, it, vi } from 'vitest';
import { loop, type Query, queryRowsSetup, type Row, ways } from './query-rows-fixtures';

const failure = new Error('read failed');

/** Rows of code around `query()` of a driver, with an iterator written by hand. Read `failsAt` fails. */
function handWrittenRows(failsAt?: number) {
  const close = vi.fn(async () => ({ done: true as const, value: undefined }));
  let reads = 0;
  const rows: AsyncIterable<Row> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        const id = ++reads;
        if (id === failsAt) throw failure;
        return id > 2 ? { done: true, value: undefined } : { done: false, value: { id } };
      },
      return: close,
    }),
  };
  return { rows, close };
}

const leaveEarly = async (query: Query) => {
  for await (const _row of query()) break;
};

// As in release 8.0: a held connection closes the rows however the reading ends, because an open cursor would block its next query. Everywhere else they are read as by `for await`, which closes only rows that it leaves early.
describe.each(ways)('rows with an iterator written by hand, of %s', (name, way) => {
  const held = name === 'a held connection';
  const setupWith = (rows: AsyncIterable<Row>) => {
    const setup = queryRowsSetup();
    setup.query.mockReturnValue(rows);
    return setup;
  };

  it(`are ${held ? 'closed once' : 'not closed'} when they were read to the end`, async () => {
    const { rows, close } = handWrittenRows();

    expect(await way(setupWith(rows), (query) => loop(query()))).toEqual([{ id: 1 }, { id: 2 }]);
    expect(close).toHaveBeenCalledTimes(held ? 1 : 0);
  });

  it('are closed once when the reader leaves early', async () => {
    const { rows, close } = handWrittenRows();

    await way(setupWith(rows), leaveEarly);
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([1, 2])(
    `are ${held ? 'closed once' : 'not closed'} when read %i fails`,
    async (failsAt) => {
      const { rows, close } = handWrittenRows(failsAt);

      await expect(way(setupWith(rows), (query) => loop(query()))).rejects.toBe(failure);
      expect(close).toHaveBeenCalledTimes(held ? 1 : 0);
    },
  );

  it('are not closed when they cannot be opened', async () => {
    const { rows, close } = handWrittenRows();
    vi.spyOn(rows, Symbol.asyncIterator).mockImplementation(() => {
      throw failure;
    });

    await expect(way(setupWith(rows), (query) => loop(query()))).rejects.toBe(failure);
    expect(close).not.toHaveBeenCalled();
  });
});
