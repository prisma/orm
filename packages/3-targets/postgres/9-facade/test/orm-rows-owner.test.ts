import { mapRows } from '@internal/framework-components/runtime';
import { orm } from '@internal/sql-orm-client';
import { ColumnRef, ProjectionItem } from '@internal/sql-relational-core/ast';
import {
  type ActivityHandle,
  activitySource,
  type RuntimeQueryable,
  type SqlMiddleware,
  startActivityOn,
} from '@internal/sql-runtime';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import postgres, { type PostgresClient } from '../src/runtime/postgres';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

type Row = Record<string, unknown>;
type Client = Pick<PostgresClient<Contract>, 'orm'>;

const contract = contractFromJson<Contract>(fixtureContractJson);
const stored = { id: '1', title: 'Hello', user_id: '7', views: '0' };
const answer = { ...stored, views_twice: '0' };
const post = { id: 1, title: 'Hello', userId: 7, views: 0 };

function connect(middleware: SqlMiddleware[] = []): PostgresClient<Contract> {
  const client = Object.assign(new pg.Client(), {
    release() {},
    query: async (request: string | { text: string; rowMode?: string }) => {
      const { text, rowMode } = typeof request === 'string' ? { text: request } : request;
      const row = text.includes('views_twice') ? answer : stored;
      return {
        command: 'SELECT',
        rowCount: 1,
        fields: Object.keys(row).map((name) => ({ name })),
        rows: rowMode === 'array' ? [Object.values(row)] : [{ ...row }],
      };
    },
  });
  const pool = Object.assign(new pg.Pool(), { connect: async () => client });
  return postgres({ contract, pg: pool, verifyContractSignature: false, middleware });
}

async function looped(rows: AsyncIterable<unknown>): Promise<unknown[]> {
  const read: unknown[] = [];
  for await (const row of rows) read.push(row);
  return read;
}

/** Ways to get rows from the ORM, each with every column of the model. */
const ways: Record<string, (db: Client) => Promise<unknown>> = {
  'all(), awaited': async (db) => await db.orm.public.Post.all(),
  'all(), looped over': (db) => looped(db.orm.public.Post.all()),
  'first()': async (db) => [await db.orm.public.Post.first()],
  'create()': async (db) => [
    await db.orm.public.Post.create({ id: 1, title: 'Hello', userId: 7, views: 0 }),
  ],
  'updateFirst()': async (db) => [
    await db.orm.public.Post.where({ id: 1 }).updateFirst({ views: 0 }),
  ],
  'updateAll()': async (db) =>
    await db.orm.public.Post.where({ userId: 7 }).updateAll({ views: 0 }),
};

/** Reads twice, changes every row of the first read, and returns the second. */
async function readAfterChanging(
  way: (db: Client) => Promise<unknown>,
  db: Client,
): Promise<unknown> {
  const rows = (await way(db)) as Row[];
  expect(rows).toEqual([post]);
  for (const row of rows) Object.assign(row, { id: 0, title: 'changed', extra: true });
  return way(db);
}

describe.each(Object.entries(ways))('a caller owns the rows of %s', (_name, way) => {
  it('so that changing one leaves a row alone that a middleware kept in onRow', async () => {
    const kept: Row[] = [];
    const db = connect([
      {
        name: 'keeps',
        familyId: 'sql',
        async onRow(row) {
          kept.push(row);
        },
      },
    ]);

    expect(await readAfterChanging(way, db)).toEqual([post]);
    expect(kept).toEqual([stored, stored]);
  });

  it('so that changing one leaves the rows alone that a middleware supplies', async () => {
    const store = [{ ...stored }];
    const db = connect([
      { name: 'supplies', familyId: 'sql', intercept: { onQuery: async () => ({ rows: store }) } },
    ]);

    expect(await readAfterChanging(way, db)).toEqual([post]);
    expect(store).toEqual([stored]);
  });

  it('so that changing one leaves the rows alone that a wrapper around the runtime keeps', async () => {
    const kept: Row[] = [];
    const db = connect();
    const runtime = db.runtime();
    const wrapped = <K extends `${string}-${string}`>(
      handle: ActivityHandle<K>,
    ): ActivityHandle<K> => ({
      ...handle,
      query: (plan, options) =>
        mapRows(handle.query(plan, options), (row) => {
          kept.push(row as Row);
          return row;
        }),
    });
    const wrapper: RuntimeQueryable = Object.assign(Object.create(runtime), {
      [activitySource]: {
        planContentHash: () => Promise.resolve('hash'),
        startActivity: async (activity: never) => wrapped(await startActivityOn(runtime, activity)),
      },
    });
    const client = { orm: orm({ context: db.context, runtime: wrapper }) } as unknown as Client;

    expect(await readAfterChanging(way, client)).toEqual([post]);
    expect(kept).toEqual([
      { id: 1, title: 'Hello', user_id: 7, views: 0 },
      { id: 1, title: 'Hello', user_id: 7, views: 0 },
    ]);
  });
});

it('leaves a column out of the rows that a middleware adds to the query and no field has', async () => {
  const seen: string[][] = [];
  const db = connect([
    {
      name: 'adds',
      familyId: 'sql',
      async beforeCompile(draft) {
        const { ast } = draft;
        if (ast.kind !== 'select') return undefined;
        const added = ProjectionItem.of('views_twice', ColumnRef.of('posts', 'views'));
        return { ...draft, ast: ast.withProjection([...ast.projection, added]) };
      },
    },
    {
      name: 'sees',
      familyId: 'sql',
      async onRow(row) {
        seen.push(Object.keys(row));
      },
    },
  ]);

  expect(await db.orm.public.Post.all()).toEqual([post]);
  expect(seen).toEqual([['id', 'title', 'user_id', 'views', 'views_twice']]);
});
