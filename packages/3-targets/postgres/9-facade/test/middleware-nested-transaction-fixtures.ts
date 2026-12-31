import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import postgres, { type PostgresTransactionContext } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
export type Tx = PostgresTransactionContext<Contract>;
export type Db = ReturnType<typeof postgres<Contract>>;
type Hook = NonNullable<SqlMiddleware['beforeEncode']>;

/** The transaction that the application's code runs in. Prisma doesn't pass it to middleware hooks, so an application that needs it there keeps it in an `AsyncLocalStorage`, as here. */
export const current = new AsyncLocalStorage<Tx>();
export const failure = new Error('undo');
export const user = (id: number) => ({ id, email: `${id}@example.com`, name: `${id}` });

let audits = 0;
export const auditRow = () => ({ id: ++audits, title: 'audit', user_id: 1, views: 0 });
export const isAudit = (sql: string) => sql.includes('"posts"');

export const transactionNow = (): Tx => {
  const tx = current.getStore();
  if (tx === undefined) throw new Error('The hook runs outside a transaction');
  return tx;
};
export const writeAudit = (tx: Pick<Tx, 'execute' | 'sql'>) =>
  tx.execute(tx.sql.public.posts.insert([auditRow()]).build());
export const auditInNestedTransaction = (tx: Pick<Tx, 'transaction'>) =>
  tx.transaction((inner) => writeAudit(inner));
/** An audit that takes `ms` and is then undone. */
export const undoneAudit = (tx: Pick<Tx, 'transaction'>, ms: number) =>
  tx
    .transaction(async (inner) => {
      await writeAudit(inner);
      await delay(ms);
      throw failure;
    })
    .catch((error: unknown) => expect(error).toBe(failure));

/** Skips the statements that write an audit, or the hook would call itself for ever. */
export const inBeforeEncode = (
  hook: Hook,
  applies: (params: readonly unknown[]) => boolean = () => true,
): SqlMiddleware => ({
  name: 'hook',
  familyId: 'sql',
  async beforeEncode(plan, ctx, params) {
    if (!isAudit(plan.sql) && applies(plan.params)) await hook(plan, ctx, params);
  },
});
/** Like `isAudit`, for hooks that run before the plan has SQL. */
export const writesAudit = (plan: object) =>
  'ast' in plan && JSON.stringify(plan.ast).includes('posts');
export const takeTurns = () => {
  let last: Promise<unknown> = Promise.resolve();
  return (job: () => Promise<unknown>) => {
    const turn = last.then(job);
    last = turn;
    return turn;
  };
};
export const hasParam = (id: number) => (params: readonly unknown[]) => params.includes(id);

/** A client on a database with the tables `users` and `posts`, where audits are written to `posts`. */
export function useAuditDatabase() {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    await pool.query(
      'CREATE TABLE users (id INT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INT)',
    );
    await pool.query(
      'CREATE TABLE posts (id INT PRIMARY KEY, title TEXT NOT NULL, user_id INT NOT NULL, views INT NOT NULL)',
    );
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('DELETE FROM posts');
    await pool.query('DELETE FROM users');
  });

  const clientWith = (...middleware: SqlMiddleware[]): Db =>
    postgres({ contract, pg: pool, verifyContractSignature: false, middleware });
  const inTransaction = (db: Db, body: (tx: Tx) => Promise<unknown>) =>
    db.transaction((tx) => current.run(tx, () => body(tx)));
  const insert = (tx: Pick<Tx, 'execute' | 'sql'>, id: number) =>
    tx.execute(tx.sql.public.users.insert([user(id)]).build());
  const stored = async () => {
    const { rows } = await pool.query<{ users: number[]; audits: number }>(
      'SELECT ARRAY(SELECT id FROM users ORDER BY id) AS users, (SELECT count(*)::int FROM posts) AS audits',
    );
    return rows[0];
  };

  return { clientWith, inTransaction, insert, stored };
}
