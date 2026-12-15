import { contractFromJson } from '@internal/postgres/static';
import {
  createDevDatabase,
  type DevDatabase,
  type PasswordCheckingProxy,
  startPasswordCheckingProxy,
  timeouts,
  withClient,
} from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { supabase } from '../src/exports/runtime';
import { grantDevDatabaseSchema } from './fixtures/dev-database-grants';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };
import { fixtureJwt } from './fixtures/example-app/db';
import { setUpSupabaseMockSchema } from './fixtures/supabase-reference/set-up-mock-schema';

const contract = contractFromJson<Contract>(contractJson);

describe('supabase() with a password', () => {
  let database: DevDatabase;
  let proxy: PasswordCheckingProxy;

  beforeEach(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, setUpSupabaseMockSchema);
    await withClient(database.connectionString, grantDevDatabaseSchema);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await proxy?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function selectOne(db: Awaited<ReturnType<typeof supabase<Contract>>>): Promise<unknown> {
    const service = db.asServiceRole();
    return service.query(service.raw.sql`SELECT 1 AS one`.returnsRow({ one: 'pg/int4@1' }).build());
  }

  it(
    'logs in with what the function given with url returns',
    async () => {
      proxy = await startPasswordCheckingProxy(
        database.connectionString,
        (password) => password === 'supabase-token',
      );
      const db = await supabase({
        contract,
        url: proxy.url,
        password: async () => 'supabase-token',
        jwtSecret: fixtureJwt,
      });
      try {
        expect(await selectOne(db)).toEqual([{ one: 1 }]);
      } finally {
        await db.close();
      }

      expect(proxy.passwords).toEqual(['supabase-token']);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'logs in with the password of a url binding',
    async () => {
      proxy = await startPasswordCheckingProxy(
        database.connectionString,
        (password) => password === 'binding-secret',
      );
      const db = await supabase({
        contract,
        binding: { kind: 'url', url: proxy.url, password: 'binding-secret' },
        jwtSecret: fixtureJwt,
      });
      try {
        expect(await selectOne(db)).toEqual([{ one: 1 }]);
      } finally {
        await db.close();
      }

      expect(proxy.passwords).toEqual(['binding-secret']);
    },
    timeouts.spinUpPpgDev,
  );
});
