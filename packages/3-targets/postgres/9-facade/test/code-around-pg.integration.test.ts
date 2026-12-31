import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg, { type QueryResult } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postgres, { type PostgresClient } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
type Db = PostgresClient<Contract>;
type User = { id: number; name: string };

const reads: Record<string, (db: Db) => PromiseLike<User[]>> = {
  'an ORM read': (db) =>
    db.orm.public.User.select('id', 'name')
      .orderBy((user) => user.id.asc())
      .all(),
  'a built query': (db) => db.query(users(db)),
  'a built query in a transaction': (db) => db.transaction((tx) => tx.query(users(tx)).toArray()),
};
const users = (on: Pick<Db, 'sql'>) =>
  on.sql.public.users
    .select('id', 'name')
    .orderBy((user) => user.id)
    .build();
const stored = [
  { id: 1, name: 'Ada' },
  { id: 2, name: 'Bob' },
];
const isRead = (statement: unknown) => /select.*\busers\b/i.test(JSON.stringify(statement ?? ''));

let database: Awaited<ReturnType<typeof createDevDatabase>>;
let pool: pg.Pool;

beforeAll(async () => {
  database = await createDevDatabase();
  pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
  await pool.query(
    'CREATE TABLE users (id INT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INT)',
  );
  await pool.query("INSERT INTO users VALUES (1, 'a', 'Ada'), (2, 'b', 'Bob')");
}, timeouts.spinUpPpgDev);

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await pool.end();
  await database.close();
}, timeouts.spinUpPpgDev);

const client = () => postgres({ contract, pg: pool, verifyContractSignature: false });

/** Puts code around `query` for all clients of pg, as an application or a tracing tool does. It sees the reads of these tests only. */
function aroundQueryOfPg(
  around: (run: () => Promise<QueryResult>, text: string) => Promise<QueryResult>,
): void {
  const own = pg.Client.prototype.query as (...args: unknown[]) => Promise<QueryResult>;
  vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
    this: pg.Client,
    ...args: unknown[]
  ) {
    const run = () => own.apply(this, args);
    return isRead(args[0]) ? around(run, JSON.stringify(args[0])) : run();
  } as never);
}

// All of this worked on release 8.0, so it has to go on working: docs/oss/versioning.md, "What stays compatible".
describe.each(Object.entries(reads))(
  'code around Client.prototype.query of pg, with %s',
  (_, read) => {
    it('changes a value by its column name, for example to mask it', async () => {
      aroundQueryOfPg(async (run) => {
        const result = await run();
        for (const row of result.rows) row.name = '***';
        return result;
      });

      expect(await read(client())).toEqual([
        { id: 1, name: '***' },
        { id: 2, name: '***' },
      ]);
    });

    it('reads a value by its column name before it returns the result, as a hook of a tracing tool does', async () => {
      const seen: unknown[] = [];
      aroundQueryOfPg(async (run) => {
        const result = await run();
        seen.push(result.rowCount, result.rows[0].name);
        return result;
      });

      expect(await read(client())).toEqual(stored);
      expect(seen).toEqual([2, 'Ada']);
    });

    it('reads the rows after it has returned the result', async () => {
      const results: QueryResult[] = [];
      aroundQueryOfPg(async (run) => {
        const result = await run();
        results.push(result);
        return result;
      });

      expect(await read(client())).toEqual(stored);
      expect(results.map(({ rows }) => rows.map((row) => row.name))).toEqual([['Ada', 'Bob']]);
    });

    it('returns the same result again, as a cache does', async () => {
      const cache = new Map<string, Promise<QueryResult>>();
      let sent = 0;
      aroundQueryOfPg((run, text) => {
        const answer = cache.get(text) ?? run();
        if (!cache.has(text)) sent++;
        cache.set(text, answer);
        return answer;
      });

      expect([await read(client()), await read(client())]).toEqual([stored, stored]);
      expect(sent).toBe(1);
    });
  },
);
