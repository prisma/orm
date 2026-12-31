import pg from 'pg';
import { describe, expect, it } from 'vitest';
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

function setup() {
  const sent: Sent[] = [];
  const row = { id: '1', title: 'Hello', user_id: '1', views: '0', comments: '[]' };
  const client = Object.assign(new pg.Client(), { release() {} });
  const inside = client as unknown as ClientInside;
  const answer = () => {
    const statement = inside._getActiveQuery();
    sent.push(statement);
    queueMicrotask(() => {
      if (statement.types !== undefined) {
        const fields = Object.keys(row).map((name) => ({ name, dataTypeID: 25, format: 'text' }));
        inside._handleRowDescription({ fields });
        inside._handleDataRow({ fields: Object.values(row) });
      }
      inside._handleCommandComplete({ text: 'SELECT 1' });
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
  return { sent, db: postgres({ contract, pg: pool, verifyContractSignature: false }) };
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

describe.each(readers)('rows that are %s', (_reader, read) => {
  it.each(Object.entries(ways))('are fetched as lists of values through %s', async (_way, way) => {
    const { db, sent } = setup();

    await way(db, read);

    const reads = sent.filter(({ types }) => types !== undefined);
    expect(reads.map(({ _rowMode }) => _rowMode)).toEqual(['array']);
  });
});

it('the rows of an ORM write are fetched as lists of values', async () => {
  const { db, sent } = setup();

  await db.orm.public.Post.create({ id: 1, title: 'Hello', userId: 1, views: 0 });

  const reads = sent.filter(({ types }) => types !== undefined);
  expect(reads.map(({ _rowMode }) => _rowMode)).toEqual(['array']);
});
