import { describe, expect, it, vi } from 'vitest';
import { BufferedRows, type SqlQueryResult } from '../../src/exports/ast';
import { fetchWholeResult, recordOf, trackFirstRead } from '../../src/exports/family-wiring';

type User = { id: number; name: string };
const result = {
  columns: ['id', 'name'],
  rows: [
    [1, 'Ada'],
    [2, 'Bob'],
  ],
} satisfies SqlQueryResult;
const records = [
  { id: 1, name: 'Ada' },
  { id: 2, name: 'Bob' },
];

function setup(answer: () => Promise<SqlQueryResult> = async () => result) {
  const send = vi.fn(answer);
  return { send, rows: new BufferedRows<User>(send) };
}

async function loop<Row>(rows: AsyncIterable<Row>): Promise<Row[]> {
  const read: Row[] = [];
  for await (const row of rows) read.push(row);
  return read;
}

async function readAsRuntime(rows: AsyncIterable<unknown>) {
  const whole = fetchWholeResult(rows);
  return whole === undefined ? { oneByOne: await loop(rows) } : { whole: await whole };
}

describe('BufferedRows', () => {
  it('gives a record for each row to a loop', async () => {
    expect(await loop(setup().rows)).toEqual(records);
  });

  it('gives rows that are records as they are', async () => {
    const { rows } = setup(async () => ({ columns: [], rows: records }));

    expect(await loop(rows)).toEqual(records);
  });

  it('gives the whole result to the runtime', async () => {
    expect(await readAsRuntime(setup().rows)).toEqual({ whole: result });
  });

  it('sends nothing until it is read, and then in the same turn', () => {
    const { send, rows } = setup();
    const iterator = rows[Symbol.asyncIterator]();
    expect(send).not.toHaveBeenCalled();

    void iterator.next();
    expect(send).toHaveBeenCalledOnce();

    const other = setup();
    void fetchWholeResult(other.rows);
    expect(other.send).toHaveBeenCalledOnce();
  });

  it.each([
    ['a loop', loop],
    ['the runtime', readAsRuntime],
  ])('gives nothing more after %s, and does not send again', async (_reader, read) => {
    const { send, rows } = setup();
    await read(rows);

    expect(await readAsRuntime(rows)).toEqual({ oneByOne: [] });
    expect(send).toHaveBeenCalledOnce();
  });

  it('sends nothing when the reader stops before the first row', async () => {
    const { send, rows } = setup();
    await rows[Symbol.asyncIterator]().return(undefined);

    expect(await readAsRuntime(rows)).toEqual({ oneByOne: [] });
    expect(send).not.toHaveBeenCalled();
  });

  it('goes on after a row that was read by hand', async () => {
    const { rows } = setup();
    await rows[Symbol.asyncIterator]().next();

    expect(await readAsRuntime(rows)).toEqual({ oneByOne: [records[1]] });
  });

  it('keeps overlapping reads in order', async () => {
    const iterator = setup().rows[Symbol.asyncIterator]();
    const read = await Promise.all([iterator.next(), iterator.next(), iterator.next()]);

    expect(read.map(({ value }) => value?.name)).toEqual(['Ada', 'Bob', undefined]);
  });

  it('is not awaited by an async function that returns it', async () => {
    const { send, rows } = setup();
    const pass = async () => rows;

    expect(await pass()).toBe(rows);
    expect(send).not.toHaveBeenCalled();
  });

  describe('goes through code that masks a value,', () => {
    const masked = records.map((record) => ({ ...record, name: '***' }));
    async function* mask(rows: AsyncIterable<User>) {
      for await (const row of rows) yield { ...row, name: '***' };
    }

    it.each<[string, (rows: BufferedRows<User>) => AsyncIterable<User>]>([
      ['a generator around it', mask],
      [
        'an iterator that was put in the place of its own',
        (rows) => {
          const own = rows[Symbol.asyncIterator].bind(rows);
          return Object.assign(rows, {
            [Symbol.asyncIterator]: () => mask({ [Symbol.asyncIterator]: own }),
          });
        },
      ],
      [
        'a class that extends it',
        () => {
          class Masked extends BufferedRows<User> {
            override [Symbol.asyncIterator]() {
              return mask({ [Symbol.asyncIterator]: () => super[Symbol.asyncIterator]() });
            }
          }
          return new Masked(async () => result);
        },
      ],
      [
        'an object that has it as prototype',
        (rows) =>
          Object.create(rows, {
            [Symbol.asyncIterator]: { value: () => mask(rows) },
          }) as BufferedRows<User>,
      ],
    ])('such as %s', async (_what, around) => {
      expect(await readAsRuntime(around(setup().rows))).toEqual({ oneByOne: masked });
    });
  });
});

describe('trackFirstRead()', () => {
  const failure = new Error('refused');
  const nothing = () => () => undefined;

  it('leaves the rows of a driver that has them all at once so', async () => {
    const begin = vi.fn(nothing);

    expect(await readAsRuntime(trackFirstRead(setup().rows, begin))).toEqual({ whole: result });
    expect(await loop(trackFirstRead(setup().rows, begin))).toEqual(records);
    expect(begin).toHaveBeenCalledTimes(2);
  });

  it('goes around the first of other rows only', async () => {
    const events: string[] = [];
    async function* rows() {
      for (const record of records) {
        events.push(record.name);
        yield record;
      }
    }
    const read = await readAsRuntime(
      trackFirstRead(rows(), () => {
        events.push('before');
        return () => events.push('answered');
      }),
    );

    expect(read).toEqual({ oneByOne: records });
    expect(events).toEqual(['before', 'Ada', 'answered', 'Bob']);
  });

  describe.each([
    ['all at once', (send: () => Promise<SqlQueryResult>) => new BufferedRows<User>(send)],
    [
      'one by one',
      (send: () => Promise<SqlQueryResult>): AsyncIterable<User> => ({
        [Symbol.asyncIterator]() {
          const left = records[Symbol.iterator]();
          return { next: () => send().then(() => left.next()) };
        },
      }),
    ],
  ])('around rows that come %s', (_how, rowsOf) => {
    it('starts in the turn of the first read, and not before', () => {
      const events: string[] = [];
      const send = async () => {
        events.push('sent');
        return result;
      };
      const begin = () => {
        events.push('started');
        return () => events.push('ended');
      };
      const iterator = trackFirstRead(rowsOf(send), begin)[Symbol.asyncIterator]();
      expect(events).toEqual([]);

      void iterator.next();
      expect(events).toEqual(['started', 'sent']);
    });

    it('ends before the reader gets the answer', async () => {
      const events: string[] = [];
      const begin = () => () => events.push('ended');
      const iterator = trackFirstRead(
        rowsOf(async () => result),
        begin,
      )[Symbol.asyncIterator]();
      await iterator.next();
      events.push('read');

      expect(events).toEqual(['ended', 'read']);
    });

    it.each<[string, () => Promise<SqlQueryResult>]>([
      ['rejects', () => Promise.reject(failure)],
      [
        'throws',
        () => {
          throw failure;
        },
      ],
    ])('ends once and gives the error when the read %s', async (_what, refuse) => {
      const end = vi.fn();

      await expect(loop(trackFirstRead(rowsOf(refuse), () => end))).rejects.toBe(failure);
      expect(end).toHaveBeenCalledOnce();
    });
  });

  it('closes rows that come one by one when the reader stops', async () => {
    const closed = vi.fn();
    async function* rows() {
      try {
        yield* records;
      } finally {
        closed();
      }
    }
    for await (const _row of trackFirstRead(rows(), nothing)) break;

    expect(closed).toHaveBeenCalledOnce();
  });

  describe.each([
    ['the first', 0],
    ['a later', 1],
  ])('closes rows that come one by one when %s read fails', (_read, failsAt) => {
    it.each<[string, () => Promise<never>]>([
      ['rejects', () => Promise.reject(failure)],
      [
        'throws',
        () => {
          throw failure;
        },
      ],
    ])('because it %s, and gives its error also when closing fails', async (_how, fail) => {
      const close = vi.fn(async () => {
        throw new Error('not closed');
      });
      let reads = 0;
      const rows: AsyncIterable<User> = {
        [Symbol.asyncIterator]: () => ({
          next: () => {
            const value = records[reads];
            if (reads++ === failsAt || value === undefined) return fail();
            return Promise.resolve({ done: false, value });
          },
          return: close,
        }),
      };

      await expect(loop(trackFirstRead(rows, nothing))).rejects.toBe(failure);
      expect(close).toHaveBeenCalledOnce();
    });
  });
});

it('recordOf() gives a column named __proto__, and the last value under a repeated name', () => {
  const record = recordOf(['id', '__proto__', 'id'], [1, 'x', 2]);

  expect(Object.entries(record)).toEqual([
    ['id', 2],
    ['__proto__', 'x'],
  ]);
  expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
});
