import type { SqlTransactionOptions } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { type Answer, type Change, startAnswerChangingProxy } from './answer-changing-proxy';
import { queryRows } from './sql-queryable-test-utils';

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const HOLD = { [Symbol.for('@prisma/begin-with-first-statement')]: true } as SqlTransactionOptions;
const transactionStartFailed = Symbol.for('@prisma/transaction-start-failed');

const admin = new pg.Client({
  connectionString: serverUrl,
  connectionTimeoutMillis: timeouts.databaseOperation,
});
const hasServer = await admin.connect().then(
  () => true,
  () => false,
);

it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
  expect(hasServer).toBe(true);
});

const QUERY_TIMEOUT_MILLIS = 300;
/** Longer than `query_timeout`, and shorter than it and the wait for the `ROLLBACK` together. */
const LATE_SECONDS = 0.45;
/** Longer than both together. */
const TOO_LATE_SECONDS = 0.9;

const statements = {
  'answered in time': (table: string) => `INSERT INTO ${table} VALUES ($1)`,
  'answered after query_timeout': (table: string) =>
    `INSERT INTO ${table} SELECT $1 FROM pg_sleep(${LATE_SECONDS})`,
  'answered after the wait for the ROLLBACK, too': (table: string) =>
    `INSERT INTO ${table} SELECT $1 FROM pg_sleep(${TOO_LATE_SECONDS})`,
  'refused in time': (table: string) => `INSERT INTO ${table} VALUES ($1), ($1)`,
  'refused after query_timeout': (table: string) =>
    `INSERT INTO ${table} SELECT $1 FROM (SELECT pg_sleep(${LATE_SECONDS})) AS late, (VALUES (1), (2)) AS twice`,
};
type When = keyof typeof statements;

const answers = ['BEGIN', 'statement', 'end', 'ROLLBACK'] as const;
const changes: readonly Change[] = [
  { does: 'nothing' },
  { does: 'lose the BEGIN on the way to the server' },
  { does: 'cut', at: 'the first statement' },
  { does: 'cut', at: 'the ROLLBACK' },
  ...answers.flatMap((answer): readonly Change[] => [
    { does: 'lose', answer },
    { does: 'double', answer },
  ]),
  { does: 'add an end before', answer: 'BEGIN' },
  { does: 'add an end before', answer: 'statement' },
  { does: 'answer the BEGIN at once, and add an end before the statement' },
];

/**
 * The rule. The answers to a `BEGIN` and one statement are known. When others came, the first statement may have run outside the transaction, so the driver must not say that nothing is stored, and must not use the connection again. As long as none came, it trusts that PostgreSQL ran both or neither.
 */
function areThoseOfPostgres(got: readonly Answer[]): boolean {
  const end = got.indexOf('end');
  const message = got.slice(0, end === -1 ? got.length : end + 1);
  return [
    ['BEGIN', 'statement', 'end'],
    ['BEGIN', 'error', 'end'],
    ['error', 'end'],
  ].some((right) => message.every((answer, place) => answer === right[place]));
}

/** The one thing that nobody can see: the `BEGIN` got lost, and neither the statement nor the `ROLLBACK` was answered in time. */
const isInvisible = (change: Change, got: readonly Answer[]) =>
  change.does === 'lose the BEGIN on the way to the server' && got.length === 0;

describe.runIf(hasServer)(
  'whatever happens to the answers to a BEGIN and its first statement',
  () => {
    let tables = 0;

    afterAll(() => admin.end());

    const cases = (['pool', 'own client', 'supplied client'] as const).flatMap((kind) =>
      (Object.keys(statements) as When[]).flatMap((when) =>
        changes.map((change) => {
          const { does, ...what } = change;
          const title = [does, ...Object.values(what)].join(' ');
          return [
            `the proxy: ${title}; the statement: ${when}; on: ${kind}`,
            { kind, when, change },
          ] as const;
        }),
      ),
    );

    it.concurrent.each(cases)(
      'nothing is stored that counts as rolled back, and nobody gets a wrong answer: %s',
      async (_name, { kind, when, change }) => {
        const table = `held_answers_${process.pid}_${tables++}`;
        await admin.query(`CREATE TABLE ${table} (value text PRIMARY KEY)`);
        const proxy = await startAnswerChangingProxy(serverUrl);
        const config = {
          connectionString: proxy.url,
          application_name: table,
          query_timeout: QUERY_TIMEOUT_MILLIS,
        };
        const client = kind === 'pool' ? new pg.Pool({ ...config, max: 1 }) : new pg.Client(config);
        if (client instanceof pg.Client) {
          client.on('error', () => undefined);
          await client.connect();
        } else client.on('error', () => undefined);
        const driver = createBoundDriverFromBinding(
          client instanceof pg.Client
            ? { kind: 'pgClient', client, ownedByDriver: kind === 'own client' }
            : { kind: 'pgPool', pool: client, ownedByDriver: false },
          { disabled: true },
          { beginWithFirstStatement: true },
        );
        const backends = async () =>
          (
            await admin.query(
              'SELECT pid, state FROM pg_stat_activity WHERE application_name = $1',
              [table],
            )
          ).rows;

        try {
          const connection = await driver.acquireConnection();
          const tx = await connection.beginTransaction(HOLD);
          const [before] = await backends();
          proxy.change(change);
          const written = await tx.execute({ sql: statements[when](table), params: ['a'] }).then(
            () => 'written',
            (error: { code?: string }) => error.code,
          );
          const rollback = await tx.rollback().then(
            () => 'confirmed',
            (error: { code?: string }) => error.code,
          );
          const rolledBack = rollback === 'confirmed';
          const got = [...proxy.answers()];
          const mark = Reflect.get(tx, transactionStartFailed);
          proxy.stop();
          await (rolledBack ? connection.release() : connection.destroy());

          const others = [];
          for (const n of [1, 2, 3]) {
            others.push(
              await queryRows(driver, 'SELECT $1::int4 AS n', [n]).catch(
                (error: { code?: string }) => error.code,
              ),
            );
          }
          // pg waits for the end of the message for good, so the ROLLBACK for this client can't go out until the application closes it.
          if (kind === 'supplied client' && change.does === 'lose' && change.answer === 'end') {
            await client.end();
          }
          await vi.waitFor(async () => {
            const states = (await backends()).map(({ state }) => state);
            expect(states.filter((state) => state !== 'idle')).toEqual([]);
          }, timeouts.databaseOperation);
          const stored = (await admin.query(`SELECT value FROM ${table}`)).rows;

          const seen = JSON.stringify({ got, written, rollback, mark, others, stored });
          const right = areThoseOfPostgres(got);
          expect(mark === 'unconfirmed', `the start is unconfirmed: ${seen}`).toBe(!right);
          if (!right) {
            expect(rolledBack, `the rollback counts as confirmed: ${seen}`).toBe(false);
            if (!got.includes('error')) {
              expect([written, rollback], seen).toContain('DRIVER.TRANSACTION_START_UNCONFIRMED');
            }
          } else if (!isInvisible(change, got)) {
            expect(stored, `nothing is stored: ${seen}`).toEqual([]);
          }
          const numbers = [1, 2, 3].map((n) => [{ n: String(n) }]);
          const refused = numbers.map(() => 'DRIVER.NOT_CONNECTED');
          expect(others, `the next queries: ${seen}`).toEqual(
            rolledBack || kind === 'pool' ? numbers : refused,
          );
          if (
            change.does === 'nothing' &&
            when !== 'answered after the wait for the ROLLBACK, too'
          ) {
            expect({ rolledBack, mark }, seen).toEqual({ rolledBack: true, mark: false });
            expect(
              (await backends()).map(({ pid }) => pid),
              'the connection is kept',
            ).toEqual([before.pid]);
          }
        } finally {
          await driver.close().catch(() => undefined);
          await client.end().catch(() => undefined);
          proxy.close();
          await admin.query(`DROP TABLE ${table}`);
        }
      },
      timeouts.databaseOperation,
    );
  },
);
