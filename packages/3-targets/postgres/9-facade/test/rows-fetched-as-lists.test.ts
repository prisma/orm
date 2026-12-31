import postgresDriver from '@internal/driver-postgres/runtime';
import { AsyncIterableResult, queryStatement } from '@internal/framework-components/runtime';
import type { SqlQueryable } from '@internal/sql-relational-core/ast';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { isOnCallStack } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import postgres, { type PostgresClient } from '../src/runtime/postgres';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(fixtureContractJson);

/** What pg makes of a statement that it is asked to send. */
interface Sent {
  /** Set on every statement whose rows are read, and not on one that only reports a count. */
  readonly types?: unknown;
  readonly _rowMode?: string;
}

/** The parts of pg's client that aren't in its types. */
interface ClientInside {
  connection: object;
  readyForQuery: boolean;
  _getActiveQuery(): Sent;
  _handleRowDescription(message: object): void;
  _handleDataRow(message: object): void;
  _handleCommandComplete(message: object): void;
  _handleReadyForQuery(message: object): void;
}

function setup(middleware: SqlMiddleware[] = [], ids: readonly string[] = ['1']) {
  const sent: Sent[] = [];
  const stored = ids.map((id) => ({
    id,
    title: 'Hello',
    user_id: '1',
    views: '0',
    comments: '[]',
  }));
  const client = Object.assign(new pg.Client(), { release() {} });
  const inside = client as unknown as ClientInside;
  const answer = () => {
    const statement = inside._getActiveQuery();
    sent.push(statement);
    queueMicrotask(() => {
      if (statement.types !== undefined) {
        const names = Object.keys(stored[0] ?? {});
        const fields = names.map((name) => ({ name, dataTypeID: 25, format: 'text' }));
        inside._handleRowDescription({ fields });
        for (const row of stored) inside._handleDataRow({ fields: Object.values(row) });
      }
      inside._handleCommandComplete({ text: `SELECT ${stored.length}` });
      inside._handleReadyForQuery({ status: 'I' });
    });
  };
  // All of the client is pg's own, because the driver asks for rows as arrays only then. What is replaced is the connection under it, which answers here instead of a server.
  inside.connection = {
    stream: {},
    parsedStatements: {},
    submittedNamedStatements: {},
    parse() {},
    bind() {},
    describe() {},
    execute() {},
    sync: answer,
    query: answer,
  };
  inside.readyForQuery = true;
  const pool = Object.assign(new pg.Pool(), { connect: async () => client });
  const db = postgres({ contract, pg: pool, verifyContractSignature: false, middleware });
  return { sent, db };
}

type Db = PostgresClient<Contract>;
type Read = AsyncIterable<unknown> & PromiseLike<unknown>;

const plan = (db: Pick<Db, 'sql'>) => db.sql.public.posts.select('id').build();
const byId = (db: Db) =>
  db.prepare({ id: 'pg/int4@1' }, (p) =>
    db.sql.public.posts
      .select('id')
      .where((f, fns) => fns.eq(f.id, p.id))
      .build(),
  );

const ways: Record<string, (db: Db, read: (rows: Read) => Promise<unknown>) => Promise<unknown>> = {
  'the client': (db, read) => read(db.query(plan(db))),
  'the runtime': (db, read) => read(db.runtime().query(plan(db))),
  'a connection': async (db, read) => {
    const connection = await db.runtime().connection();
    await read(connection.query(plan(db)));
    await connection.release();
  },
  'a transaction on a connection': async (db, read) => {
    const connection = await db.runtime().connection();
    const transaction = await connection.transaction();
    await read(transaction.query(plan(db)));
    await transaction.commit();
    await connection.release();
  },
  'a transaction': (db, read) => db.transaction((tx) => read(tx.query(plan(tx)))),
  'a nested transaction': (db, read) =>
    db.transaction((tx) => tx.transaction((inner) => read(inner.query(plan(inner))))),
  'a prepared statement': async (db, read) => read((await byId(db)).query(db.runtime(), { id: 1 })),
  'a prepared statement in a transaction': async (db, read) => {
    const statement = await byId(db);
    return db.transaction((tx) => read(statement.query(tx, { id: 1 })));
  },
  'an ORM read': (db, read) => read(db.orm.public.Post.all()),
  'an ORM read with a relation': (db, read) => read(db.orm.public.Post.include('comments').all()),
  'an ORM read in a transaction': (db, read) =>
    db.transaction((tx) => read(tx.orm.public.Post.all())),
  'a prepared ORM read': async (db, read) => {
    const statement = await db.prepare({}, () => db.orm.public.Post.prepared.all());
    return read(statement.query(db.runtime(), {}));
  },
  'an ORM write that returns its rows': (db, read) =>
    read(db.orm.public.Post.where({ userId: 1 }).updateAll({ views: 0 })),
  'an ORM write that returns its rows with a relation': (db, read) =>
    read(db.orm.public.Post.where({ id: 1 }).include('comments').updateAll({ views: 0 })),
};

const readers: ReadonlyArray<readonly [string, (rows: Read) => Promise<unknown>]> = [
  ['awaited', async (rows) => await rows],
  [
    'looped over',
    async (rows) => {
      for await (const _row of rows);
    },
  ],
];

/** Records how the rows of `on` are read, and of every connection and transaction that it opens. The rows themselves stay the driver's own, so this also notices when the runtime no longer recognizes them. */
function watchReads<T extends SqlQueryable>(on: T, readAs: string[]): T {
  const own = on.query.bind(on);
  const query: SqlQueryable['query'] = (request) =>
    own(
      // The driver reads this field when it is about to send, in the turn in which its rows are read.
      Object.defineProperty({ ...request }, 'preparedStatementHandle', {
        get() {
          readAs.push(isOnCallStack('fetchWholeResult') ? 'as a whole' : 'one by one');
          return request.preparedStatementHandle;
        },
      }),
    );
  Object.assign(on, { query });
  for (const opens of ['acquireConnection', 'beginTransaction', 'savepoint']) {
    const open: unknown = Reflect.get(on, opens);
    if (typeof open !== 'function') continue;
    Object.assign(on, {
      [opens]: async (...args: unknown[]) => watchReads(await open.apply(on, args), readAs),
    });
  }
  return on;
}

describe.each(readers)('rows that are %s', (_reader, read) => {
  it.each(Object.entries(ways))(
    'are fetched as lists of values, and taken as a whole, through %s',
    async (_way, way) => {
      const readAs: string[] = [];
      const create = postgresDriver.create.bind(postgresDriver);
      const created = vi
        .spyOn(postgresDriver, 'create')
        .mockImplementation((...args) => watchReads(create(...args), readAs));
      const { db, sent } = setup();

      try {
        await way(db, read);
      } finally {
        created.mockRestore();
      }

      const reads = sent.filter(({ types }) => types !== undefined);
      expect(new Set(reads.map(({ _rowMode }) => _rowMode))).toEqual(new Set(['array']));
      expect(new Set(readAs)).toEqual(new Set(['as a whole']));
    },
  );
});

describe('when a library has replaced the global Promise and a hook waits for each row', () => {
  const collectors: typeof readers = [
    ['awaited', async (rows) => await rows],
    [
      'looped over',
      async (rows) => {
        const read: unknown[] = [];
        for await (const row of rows) {
          read.push(row);
          if (read.length > 3) break;
        }
        return read;
      },
    ],
  ];
  const waits: SqlMiddleware = { name: 'waits', familyId: 'sql', async onRow() {} };

  async function rowsOf(way: (typeof ways)[string], read: (rows: Read) => Promise<unknown>) {
    let rows: unknown;
    await way(setup([waits]).db, async (result) => {
      rows = await read(result);
    });
    return rows;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe.each(collectors)('rows that are %s', (_reader, read) => {
    it.each(Object.entries(ways))('are rows through %s', async (_way, way) => {
      const expected = await rowsOf(way, read);
      // The promises of bluebird have a method `done`.
      vi.stubGlobal(
        'Promise',
        class extends Promise<unknown> {
          done() {}
        },
      );

      expect(expected).toEqual([expect.objectContaining({ id: 1 })]);
      expect(await rowsOf(way, read)).toEqual(expected);
    });
  });
});

describe('four reads at once, one of which fails', () => {
  const refuses: SqlMiddleware = {
    name: 'refuses',
    familyId: 'sql',
    async onRow(row) {
      if (Number(Object.values(row)[0]) === 2) throw new Error('refused');
    },
  };

  it.each(Object.entries(ways))(
    'settle in the order they were asked for, through %s',
    async (_name, way) => {
      const settled: string[] = [];
      await way(setup([refuses], ['1', '2', '3']).db, async (rows) => {
        const iterator = rows[Symbol.asyncIterator]();
        const reads = [1, 2, 3, 4].map((read) =>
          iterator.next().then(
            () => settled.push(`${read}`),
            () => settled.push(`${read} failed`),
          ),
        );
        await Promise.all(reads);
      });

      expect(settled.map((read) => read.slice(0, 1))).toEqual(['1', '2', '3', '4']);
      expect(settled.filter((read) => read.endsWith('failed'))).toHaveLength(1);
    },
  );
});

describe('rows that are awaited', () => {
  /** The prototype of the reader that a result holds, to spy on its `next()`. These classes aren't exported. */
  const readerOf = (result: AsyncIterableResult<unknown>): { next(): unknown } =>
    Object.getPrototypeOf(Reflect.get(result, 'generator'));
  const statementRows = vi.spyOn(
    readerOf(
      queryStatement({
        begin: () => Promise.reject(new Error('not read')) as never,
        open: () => Promise.reject(new Error('not read')),
      }),
    ),
    'next',
  );
  async function* generated() {}
  const iteratorRows = vi.spyOn(readerOf(AsyncIterableResult.fromGenerator(generated())), 'next');
  afterEach(() => {
    statementRows.mockClear();
    iteratorRows.mockClear();
  });
  afterAll(() => {
    statementRows.mockRestore();
    iteratorRows.mockRestore();
  });

  it.each(Object.entries(ways))('are never asked for one by one through %s', async (_way, way) => {
    await way(setup().db, async (rows) => await rows);

    expect(statementRows).not.toHaveBeenCalled();
    expect(iteratorRows).not.toHaveBeenCalled();
  });

  // Through these ways, the ORM reads all rows at once, to put the related rows into them.
  const takenWhole = [
    'an ORM read with a relation',
    'an ORM write that returns its rows with a relation',
  ];

  // This guards speed, which no other test here would notice: a layer that loops over the result beneath it costs a promise for each row.
  it.each(Object.entries(ways))(
    'reach a loop without another loop, through %s',
    async (name, way) => {
      await way(setup().db, async (rows) => {
        for await (const _row of rows);
      });

      expect({
        oneByOne: statementRows.mock.calls.length !== 0,
        throughAnotherLoop: iteratorRows.mock.calls.length !== 0,
      }).toEqual({ oneByOne: !takenWhole.includes(name), throughAnotherLoop: false });
    },
  );
});

it('the rows of an ORM write are fetched as lists of values', async () => {
  const { db, sent } = setup();

  await db.orm.public.Post.create({ id: 1, title: 'Hello', userId: 1, views: 0 });

  const reads = sent.filter(({ types }) => types !== undefined);
  expect(reads.map(({ _rowMode }) => _rowMode)).toEqual(['array']);
});
