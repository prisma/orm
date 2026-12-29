import type { SqlQueryResult } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { recordOf } from '../src/codecs/decoding';
import {
  type Query,
  type QueryRowsOptions,
  queryRowsSetup,
  type Row,
  ways,
} from './query-rows-fixtures';

const answer = (rows: SqlQueryResult['rows'], columns = ['id']) => ({
  queryAll: () => Promise.resolve({ columns, rows }),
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
    it('come from queryAll(), in the same steps as from query()', async () => {
      const setup = queryRowsSetup(answer([[1], [2]]));

      expect(await way(setup, async (query) => read(query))).toEqual([{ id: 1 }, { id: 2 }]);

      expect(setup.queryAll).toHaveBeenCalledOnce();
      expect(setup.query).not.toHaveBeenCalled();
      expect(setup.trace).toEqual([
        'onRow 1',
        'decode 1',
        'onRow 2',
        'decode 2',
        'ended succeeded 2 driver',
      ]);
    });

    it('come from query() when queryAll() declines', async () => {
      const setup = queryRowsSetup({ ids: [1], queryAll: () => undefined });

      expect(await way(setup, async (query) => read(query))).toEqual([{ id: 1 }]);

      expect(setup.queryAll).toHaveBeenCalledOnce();
      expect(setup.query).toHaveBeenCalledOnce();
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
    'may give records, which are read as those of query() are: %s',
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
    const setup = queryRowsSetup({ queryAll: () => Promise.reject(failure) });

    await expect(setup.runtime.query(setup.plan).toArray()).rejects.toBe(failure);

    expect(setup.trace).toEqual(['ended failed 0 driver']);
  });

  it('is not asked when middleware supplies the rows', async () => {
    const { rows, queryAll } = await first({
      ...answer([[1]]),
      onQuery: async () => ({ rows: [{ id: 7 }] }),
    });

    expect(rows).toEqual([{ id: 7 }]);
    expect(queryAll).not.toHaveBeenCalled();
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

it('the record that an onRow hook gets for a list has a column named __proto__, too', () => {
  const record = recordOf(['id', '__proto__'], [1, 'x']);

  expect(Object.entries(record)).toEqual([
    ['id', 1],
    ['__proto__', 'x'],
  ]);
  expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
});

describe('a row that is a list but did not come from queryAll()', () => {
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
