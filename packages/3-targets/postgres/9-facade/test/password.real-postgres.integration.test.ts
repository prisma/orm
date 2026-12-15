import { timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const MAINTENANCE_URL =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const ROLE = 'prisma_8_facade_password_login';
const PASSWORD = 'facade-login-secret';

const contract = contractFromJson<Contract>(contractJson);
const options = { contract, verifyContractSignature: false as const };

async function onMaintenance(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: MAINTENANCE_URL });
  try {
    await client.connect();
    await client.query(sql);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function isRealPostgresAvailable(): Promise<boolean> {
  try {
    await onMaintenance('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

function roleUrl(): string {
  const url = new URL(MAINTENANCE_URL);
  url.username = ROLE;
  url.password = '';
  return url.toString();
}

function countingPassword(password: string) {
  const fn = async () => {
    fn.calls += 1;
    return password;
  };
  fn.calls = 0;
  return fn;
}

type Queryable = Pick<ReturnType<typeof postgres<Contract>>, 'query' | 'raw'>;

async function currentUser(db: Queryable): Promise<unknown> {
  return db
    .query(db.raw.sql`SELECT current_user AS who`.returnsRow({ who: 'pg/text@1' }).build())
    .toArray();
}

const realPostgresAvailable = await isRealPostgresAvailable();

it.runIf(inCi)(
  'has the PostgreSQL server its password login tests run against when it runs in CI',
  () => {
    expect(
      realPostgresAvailable,
      'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the password login tests skipped',
    ).toBe(true);
  },
);

describe.runIf(realPostgresAvailable)(
  'logging in to a real Postgres with a password',
  { timeout: timeouts.databaseOperation },
  () => {
    beforeAll(async () => {
      await onMaintenance(`DROP ROLE IF EXISTS ${ROLE}`);
      await onMaintenance(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${PASSWORD}'`);
    }, timeouts.databaseOperation);

    afterAll(async () => {
      await onMaintenance(`DROP ROLE IF EXISTS ${ROLE}`);
    }, timeouts.databaseOperation);

    it('postgres() logs in with what the function returns, and calls it for each new connection', async () => {
      const password = countingPassword(PASSWORD);
      const db = postgres({ ...options, url: roleUrl(), password });
      try {
        await db.transaction(async (tx) => {
          expect(await currentUser(tx)).toEqual([{ who: ROLE }]);
          expect(await currentUser(db)).toEqual([{ who: ROLE }]);
        });
      } finally {
        await db.close();
      }

      expect(password.calls).toBe(2);
    });

    it('postgres() fails the query when the function returns a wrong password', async () => {
      const db = postgres({ ...options, url: roleUrl(), password: () => 'wrong-password' });
      try {
        await expect(currentUser(db)).rejects.toMatchObject({ sqlState: '28P01' });
      } finally {
        await db.close();
      }
    });

    it('postgres() fails the query with the error of a function that rejects as its cause', async () => {
      const tokenServiceDown = new Error('token service unavailable');
      const db = postgres({
        ...options,
        url: roleUrl(),
        password: () => Promise.reject(tokenServiceDown),
      });
      try {
        await expect(currentUser(db)).rejects.toMatchObject({
          name: 'SqlConnectionError',
          cause: tokenServiceDown,
        });
      } finally {
        await db.close();
      }
    });

    it('postgresServerless().connect() logs in with what the function returns, calling it on each connect()', async () => {
      const serverless = postgresServerless(options);
      const password = countingPassword(PASSWORD);
      for (const _ of [1, 2]) {
        await using db = await serverless.connect({ url: roleUrl(), password });
        expect(await currentUser(db)).toEqual([{ who: ROLE }]);
      }

      expect(password.calls).toBe(2);
    });

    it('postgresServerless().connect() fails with the error of a function that rejects in its causes', async () => {
      const tokenServiceDown = new Error('token service unavailable');
      const failure = await postgresServerless(options)
        .connect({ url: roleUrl(), password: () => Promise.reject(tokenServiceDown) })
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({
        code: 'DRIVER.CONNECTION_FAILED',
        cause: { cause: tokenServiceDown },
      });
    });
  },
);
