import pg from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import postgres, { type PostgresClient } from '../src/runtime/postgres';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(fixtureContractJson);

type Db = PostgresClient<Contract>;

const queryOfPg = vi.spyOn(pg.Client.prototype, 'query');

afterAll(() => {
  queryOfPg.mockRestore();
});

/** A client on a stand-in for pg, which keeps the values of each statement it is sent. */
function setup() {
  const sent: (readonly unknown[])[] = [];
  const row = { id: '1', title: 'Hello', user_id: '1', views: '0', comments: '[]' };
  const fields = Object.keys(row).map((name) => ({ name }));
  const query = async (request: string | { rowMode?: string; values?: unknown[] }) => {
    if (typeof request === 'string') return { command: request, rows: [], fields: [] };
    sent.push(request.values ?? []);
    const rows = [request.rowMode === 'array' ? Object.values(row) : row];
    return { command: 'SELECT', rowCount: 1, fields, rows };
  };
  queryOfPg.mockImplementation(query as never);
  const client = Object.assign(new pg.Client(), { release() {} });
  const pool = Object.assign(new pg.Pool(), { connect: async () => client });
  return { sent, db: postgres({ contract, pg: pool, verifyContractSignature: false }) };
}

const post = (id: number) => ({ id, title: 'Hello', userId: 1, views: 0 });

const callsWithOneStatement: Record<
  'one record' | 'a list' | 'a count',
  Record<string, (tx: Pick<Db, 'orm'>, id: number) => Promise<unknown>>
> = {
  'one record': {
    'first()': (tx, id) => tx.orm.public.Post.where({ id }).first(),
    'create()': (tx, id) => tx.orm.public.Post.create(post(id)),
    'updateFirst()': (tx, id) => tx.orm.public.Post.where({ id }).updateFirst({ views: 0 }),
    'deleteFirst()': (tx, id) => tx.orm.public.Post.where({ id }).deleteFirst(),
    'upsert()': (tx, id) =>
      tx.orm.public.Post.upsert({ create: post(id), update: { title: 'Hello' } }),
  },
  'a list': {
    'an awaited all()': (tx, id) => tx.orm.public.Post.where({ id }).all().toArray(),
    'a looped all()': async (tx, id) => {
      for await (const _row of tx.orm.public.Post.where({ id }).all());
    },
    'an awaited all() with a relation': (tx, id) =>
      tx.orm.public.Post.where({ id }).include('comments').all().toArray(),
    'createAll()': (tx, id) => tx.orm.public.Post.createAll([post(id)]).toArray(),
    'updateAll()': (tx, id) => tx.orm.public.Post.where({ id }).updateAll({ views: 0 }).toArray(),
    'deleteAll()': (tx, id) => tx.orm.public.Post.where({ id }).deleteAll().toArray(),
  },
  'a count': {
    'createAndCount()': (tx, id) => tx.orm.public.Post.createAndCount([post(id)]),
    'updateAndCount()': (tx, id) => tx.orm.public.Post.where({ id }).updateAndCount({ views: 0 }),
    'deleteAndCount()': (tx, id) => tx.orm.public.Post.where({ id }).deleteAndCount(),
  },
};

/** Our documentation does not promise in which order calls that start together send their statements. These tests keep the order as it is all the same, because if it changed, an application that starts two calls at once could store or read something else than before. */
describe('calls that start together in a transaction', () => {
  const calls = Object.values(callsWithOneStatement).flatMap((callsOfKind, turn) =>
    Object.entries(callsOfKind).map(([name, start]) => ({ name, turn, start })),
  );

  it.each(calls.flatMap((first) => calls.map((second) => ({ first, second }))))(
    'send the calls that return one record first, then lists, then counts, and otherwise in the order they started: $first.name, then $second.name',
    async ({ first, second }) => {
      const { db, sent } = setup();

      await db.transaction((tx) => Promise.all([first.start(tx, 701), second.start(tx, 702)]));

      const ids = sent.flatMap(
        (values) => values.find((value) => value === 701 || value === 702) ?? [],
      );
      expect(ids).toEqual(second.turn < first.turn ? [702, 701] : [701, 702]);
    },
  );
});
