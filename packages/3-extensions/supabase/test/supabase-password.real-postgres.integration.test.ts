import { contractFromJson } from '@internal/postgres/static';
import { timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { supabase } from '../src/exports/runtime';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };
import { fixtureJwt } from './fixtures/example-app/db';

const MAINTENANCE_URL =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const ROLE = 'prisma_8_supabase_password_login';
const PASSWORD = 'supabase-login-secret';

const contract = contractFromJson<Contract>(contractJson);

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

const realPostgresAvailable = await isRealPostgresAvailable();

it.runIf(inCi)(
  'has the PostgreSQL server its supabase password login test run against when it runs in CI',
  () => {
    expect(
      realPostgresAvailable,
      'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the supabase password login test skipped',
    ).toBe(true);
  },
);

describe.runIf(realPostgresAvailable)(
  'supabase() logging in to a real Postgres with a password',
  { timeout: timeouts.databaseOperation },
  () => {
    beforeAll(async () => {
      await onMaintenance(`DROP ROLE IF EXISTS ${ROLE}`);
      await onMaintenance(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${PASSWORD}'`);
      await onMaintenance(
        "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$",
      );
      await onMaintenance(`GRANT service_role TO ${ROLE}`);
    }, timeouts.databaseOperation);

    afterAll(async () => {
      await onMaintenance(`DROP ROLE IF EXISTS ${ROLE}`);
    }, timeouts.databaseOperation);

    it('logs in with what the function given with url returns', async () => {
      const url = new URL(MAINTENANCE_URL);
      url.username = ROLE;
      url.password = '';
      let calls = 0;
      const db = await supabase({
        contract,
        url: url.toString(),
        password: async () => {
          calls += 1;
          return PASSWORD;
        },
        jwtSecret: fixtureJwt,
        verifyContractSignature: false,
      });
      try {
        const service = db.asServiceRole();
        const rows = await service.query(
          service.raw.sql`SELECT session_user AS who`.returnsRow({ who: 'pg/text@1' }).build(),
        );
        expect(rows).toEqual([{ who: ROLE }]);
      } finally {
        await db.close();
      }

      expect(calls).toBe(1);
    });
  },
);
