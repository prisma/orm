import type { SqlQueryResult } from '@internal/sql-relational-core/ast';
import { isOnCallStack } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  type Query,
  type QueryRowsOptions,
  queryRowsSetup,
  type Row,
  ways,
} from './query-rows-fixtures';

const answer = (rows: SqlQueryResult['rows'], columns = ['id']) => ({
  fetchAll: () => Promise.resolve({ columns, rows }),
});

/** Like `answer`, and adds to `readAs` whether the runtime took the rows as a whole or one by one. */
const watchedAnswer = (rows: SqlQueryResult['rows'], readAs: string[]) => ({
  fetchAll: () => {
    readAs.push(isOnCallStack('fetchWholeResult') ? 'as a whole' : 'one by one');
    return Promise.resolve({ columns: ['id'], rows });
  },
});

const collect = async (query: Query): Promise<Row[]> => {
  const read: Row[] = [];
  for await (const row of query()) read.push(row);
  return read;
};

const readers: ReadonlyArray<readonly [string, (query: Query) => PromiseLike<Row[]>]> = [
  ['awaited', (query) => query()],
  ['looped over', collect],
];

describe.each(ways)('rows of %s', (_way, way) => {
  describe.each(readers)('%s', (_reader, read) => {
    it('are taken as a whole from a driver that has them all at once, in the same steps as one by one', async () => {
      const readAs: string[] = [];
      const setup = queryRowsSetup(watchedAnswer([[1], [2]], readAs));

      expect(await way(setup, async (query) => read(query))).toEqual([{ id: 1 }, { id: 2 }]);

      expect(readAs).toEqual(['as a whole']);
      expect(setup.query).toHaveBeenCalledOnce();
      expect(setup.trace).toEqual([
        'onRow 1',
        'decode 1',
        'onRow 2',
        'decode 2',
        'ended succeeded 2 driver',
      ]);
    });

    it('are the ones that code around query() of the driver yields', async () => {
      const readAs: string[] = [];
      const setup = queryRowsSetup(watchedAnswer([[1], [2]], readAs));
      const own = setup.query.getMockImplementation() as () => AsyncIterable<Row>;
      setup.query.mockImplementation(async function* () {
        for await (const { id } of own()) yield { id: Number(id) * 10 };
      });

      expect(await way(setup, async (query) => read(query))).toEqual([{ id: 10 }, { id: 20 }]);
      expect(readAs).toEqual(['one by one']);
    });
  });
});

const first = async (options: QueryRowsOptions) => {
  const setup = queryRowsSetup(options);
  return { rows: await setup.runtime.query(setup.plan), ...setup };
};

describe('a driver that answers with every row at once', () => {
  it.each([
    ['with an onRow middleware', false],
    ['without one', true],
  ])('gives the last value under a repeated column name: %s', async (_case, withoutOnRow) => {
    const { rows } = await first({ ...answer([[1, 'x', 2]], ['id', 'other', 'id']), withoutOnRow });

    expect(rows).toEqual([{ id: 2 }]);
  });

  it.each([
    ['with an onRow middleware', false],
    ['without one', true],
  ])('reports a column that is missing: %s', async (_case, withoutOnRow) => {
    await expect(first({ ...answer([[1]], ['other']), withoutOnRow })).rejects.toMatchObject({
      code: 'RUNTIME.RAW_ROW_COLUMN_MISSING',
      details: { column: 'id', resultColumns: ['other'] },
    });
  });

  it.each([
    ['with an onRow middleware', false],
    ['without one', true],
  ])(
    'may give records, which are read as rows that come one by one: %s',
    async (_case, withoutOnRow) => {
      const { rows } = await first({
        ...answer([{ id: 1, other: 'x' }, { id: 2 }], []),
        withoutOnRow,
      });

      expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
      await expect(first({ ...answer([{ other: 'x' }], []), withoutOnRow })).rejects.toMatchObject({
        code: 'RUNTIME.RAW_ROW_COLUMN_MISSING',
        details: { column: 'id', resultColumns: ['other'] },
      });
    },
  );

  it('reads rows whose codec waits', async () => {
    const { rows } = await first({ ...answer([[1], [null]]), withoutOnRow: true, waits: true });

    expect(rows).toEqual([{ id: 1 }, { id: null }]);
  });

  it('fails the statement when it rejects', async () => {
    const failure = new Error('driver failed');
    const setup = queryRowsSetup({ fetchAll: () => Promise.reject(failure) });

    await expect(setup.runtime.query(setup.plan).toArray()).rejects.toBe(failure);

    expect(setup.trace).toEqual(['ended failed 0 driver']);
  });

  it('is not asked when middleware supplies the rows', async () => {
    const { rows, fetchAll } = await first({
      ...answer([[1]]),
      onQuery: async () => ({ rows: [{ id: 7 }] }),
    });

    expect(rows).toEqual([{ id: 7 }]);
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it('counts the rows up to one that cannot be decoded', async () => {
    const setup = queryRowsSetup({ ...answer([[1], [2], [3]]), undecodable: 2 });

    await expect(setup.runtime.query(setup.plan).toArray()).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });

    expect(setup.trace.at(-1)).toBe('ended failed 2 driver');
  });

  it('stops between two rows when the signal aborts', async () => {
    const setup = queryRowsSetup(answer([[1], [2]]));
    const controller = new AbortController();
    const loop = async () => {
      for await (const _row of setup.runtime.query(setup.plan, { signal: controller.signal })) {
        controller.abort();
      }
    };

    await expect(loop()).rejects.toMatchObject({ code: 'RUNTIME.ABORTED' });

    expect(setup.trace).toEqual(['onRow 1', 'decode 1', 'ended failed 1 driver']);
  });
});

describe('a row that is a list but did not come in a whole result', () => {
  const rows = [[1]] as unknown as Record<string, unknown>[];
  const listRow = {
    code: 'RUNTIME.RAW_ROW_COLUMN_MISSING',
    details: { column: 'id', resultColumns: ['0'] },
  };

  it('is refused when middleware supplies it', async () => {
    await expect(first({ onQuery: async () => ({ rows }) })).rejects.toMatchObject(listRow);
  });

  it.each([
    ['with an onRow middleware', false],
    ['without one', true],
  ])('is refused when query() gives it: %s', async (_case, withoutOnRow) => {
    const setup = queryRowsSetup({ withoutOnRow });
    setup.query.mockImplementation(async function* () {
      yield* rows;
    });

    await expect(setup.runtime.query(setup.plan).toArray()).rejects.toMatchObject(listRow);
  });
});
