import {
  faultsOfResultEnd,
  resultEndCases,
  type StreamedStatement,
  timeouts,
} from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';

const SMALL = 4;
const LARGE = 5000;

const read = (rows: number): StreamedStatement => ({
  sql: `SELECT n FROM generate_series(1, ${rows}) AS n`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: false,
});

const failingRead = (rows: number): StreamedStatement => ({
  sql: `SELECT n, 1 / (${rows} - n) AS one FROM generate_series(1, ${rows}) AS n`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: false,
  failsLateWith: '22012',
  failureAbortsTransaction: true,
});

const write = (rows: number): StreamedStatement => ({
  sql: `INSERT INTO target SELECT n FROM generate_series(1, ${rows}) AS n RETURNING n`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: true,
});

/** Its last row breaks the primary key. */
const failingWrite = (rows: number): StreamedStatement => ({
  sql: `INSERT INTO target SELECT n % ${rows - 1} FROM generate_series(1, ${rows}) AS n RETURNING n`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: true,
  failsLateWith: '23505',
  failureAbortsTransaction: true,
});

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';

const hasServer = await (async () => {
  const client = new pg.Client({
    connectionString: serverUrl,
    connectionTimeoutMillis: timeouts.databaseOperation,
  });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
})();

it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
  expect(
    hasServer,
    'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the tests of the ends of a streamed result were skipped',
  ).toBe(true);
});

const statements = {
  'a small read': read(SMALL),
  'a large read': read(LARGE),
  'a small read that fails late': failingRead(SMALL),
  'a large read that fails late': failingRead(LARGE),
  'a small write': write(SMALL),
  'a large write': write(LARGE),
  'a small write that fails late': failingWrite(SMALL),
  'a large write that fails late': failingWrite(LARGE),
};

/** Read two rows at a time, a result of four rows does not arrive at once. */
const inSmallBatches = Object.fromEntries(
  Object.entries(statements).map(([name, statement]) => [
    name,
    { ...statement, arrivesAtOnce: false },
  ]),
);

describe.runIf(hasServer).each([
  ['many rows at a time', {}, statements],
  ['two rows at a time', { batchSize: 2 }, inSmallBatches],
  ['in growing batches', { batchSize: 'auto' }, statements],
] as const)('a result read through a cursor keeps its promises, %s', (_, cursor, cases) => {
  const schema = `stream_ends_${process.pid}_${'batchSize' in cursor ? cursor.batchSize : 'many'}`;
  let admin: pg.Client;
  let driver: ReturnType<typeof createBoundDriverFromBinding>;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: serverUrl });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`CREATE TABLE ${schema}.target (n INT PRIMARY KEY)`);
    await admin.query(`CREATE TABLE ${schema}.marker (n INT)`);
  }, timeouts.databaseOperation);
  afterAll(async () => {
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }, timeouts.databaseOperation);
  // A pool for each case, so that a connection that one of them leaves busy does not fail the next.
  beforeEach(async () => {
    await admin.query(`TRUNCATE ${schema}.target, ${schema}.marker`);
    const pool = new pg.Pool({
      connectionString: serverUrl,
      options: `-c search_path=${schema}`,
      max: 1,
    });
    driver = createBoundDriverFromBinding({ kind: 'pgPool', pool, ownedByDriver: true }, cursor);
  });

  // `release()` doesn't close a query that is still being read.
  it.each(resultEndCases(cases).filter(([, { ender }]) => ender !== 'release of the connection'))(
    '%s',
    async (_, each) => {
      const faults = await faultsOfResultEnd(driver, each);
      expect(faults).toEqual([]);
      await driver.close();
    },
    4 * timeouts.databaseOperation,
  );
});
