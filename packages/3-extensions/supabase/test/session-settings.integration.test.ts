import { contractFromJson } from '@internal/postgres/static';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { SignJWT } from 'jose';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { supabase } from '../src/exports/runtime';
import { grantDevDatabaseSchema } from './fixtures/dev-database-grants';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };
import { fixtureJwt } from './fixtures/example-app/db';
import { setUpSupabaseMockSchema } from './fixtures/supabase-reference/set-up-mock-schema';

const contract = contractFromJson<Contract>(contractJson);

describe('the session settings of a Supabase client on a pool the application supplies', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, setUpSupabaseMockSchema);
    await withClient(database.connectionString, grantDevDatabaseSchema);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it(
    'hold again for the next role scope after the RESET ALL that ends one, whatever the session went back to',
    async () => {
      const pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
      const db = await supabase({ contract, pg: pool, jwtSecret: fixtureJwt });
      const service = db.asServiceRole();
      const dateStyle = async () => {
        const rows = await service.query(
          service.raw.sql`SELECT current_setting('DateStyle') AS style`
            .returnsRow({ style: 'pg/text@1' })
            .build(),
        );
        return rows[0]?.style;
      };

      try {
        await pool.query("SET DateStyle TO 'German, DMY'");
        const first = await dateStyle();
        await pool.query("SET DateStyle TO 'German, DMY'");
        const second = await dateStyle();

        expect({ first, second }).toEqual({
          first: expect.stringMatching(/^ISO/),
          second: expect.stringMatching(/^ISO/),
        });
      } finally {
        await db.close();
        await pool.end();
      }
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'leave no role or JWT claims for the .supabase admin root, which runs as the login role',
    async () => {
      const userId = crypto.randomUUID();
      const loginRole = await withClient(database.connectionString, async (client) => {
        await client.query(
          'INSERT INTO auth.users (id, email, created_at, updated_at) VALUES ($1, $2, now(), now())',
          [userId, 'admin@example.com'],
        );
        const result = await client.query<{ role: string }>('SELECT current_user AS role');
        return result.rows[0]?.role;
      });
      const pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
      const db = await supabase({ contract, pg: pool, jwtSecret: fixtureJwt });
      const jwt = await new SignJWT({ sub: userId, role: 'authenticated' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(new TextEncoder().encode(fixtureJwt));
      const admin = db.asServiceRole().supabase;
      const adminSession = async () => {
        const rows = await admin
          .query(
            admin.sql.auth.users
              .select('role', (_f, fns) => fns.raw`current_user::text`.returns('pg/text@1'))
              .select('claims', (_f, fns) =>
                fns.raw`coalesce(current_setting('request.jwt.claims', true), '')`.returns(
                  'pg/text@1',
                ),
              )
              .where((f, fns) => fns.eq(f.id, userId))
              .build(),
          )
          .toArray();
        return rows[0];
      };

      try {
        const user = await db.asUser(jwt);
        await user.query(user.raw.sql`SELECT 1 AS one`.returnsRow({ one: 'pg/int4@1' }).build());
        const afterQuery = await adminSession();
        await expect(
          user.transaction(async (tx) => {
            await tx.query(tx.raw.sql`SELECT 1 AS one`.returnsRow({ one: 'pg/int4@1' }).build());
            throw new Error('roll back');
          }),
        ).rejects.toThrow('roll back');
        const afterRollback = await adminSession();

        expect({ afterQuery, afterRollback }).toEqual({
          afterQuery: { role: loginRole, claims: '' },
          afterRollback: { role: loginRole, claims: '' },
        });
        expect(loginRole).not.toBe('service_role');
      } finally {
        await db.close();
        await pool.end();
      }
    },
    timeouts.spinUpPpgDev,
  );
});
