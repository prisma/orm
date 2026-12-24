import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import {
  runOnEngine,
  setupTestDirectoryFromFixtures,
  withTempDir,
} from '../utils/cli-test-helpers';

const VIEW_CONTRACT = fileURLToPath(
  new URL('./fixtures/view/generated/contract.json', import.meta.url),
);

const TABLES_SQL = `
  create type order_state as enum ('open', 'paid');
  create table customer (
    id int4 primary key,
    region text not null,
    constraint customer_region_check_9bd1d600 check (region in ('north', 'south'))
  );
  create table "order" (customer_id int4 not null, price numeric not null, state order_state not null);
`;

/** A view of the declared table alone, so that the database has no table that `db update` would drop. */
const viewOfDeclaredTableSql = (orders: string) => `
  create view customer_totals as
    select id as customer_id, region, ${orders} as orders, 1::numeric as spent,
      1::numeric(10, 2) as average, 'open'::order_state as last_state,
      null::jsonb as address, array['x'::text] as products
    from customer;
`;

const viewSql = (kind: string, orders: string) => `
  create ${kind} customer_totals as
    select c.id as customer_id, c.region, ${orders} as orders, sum(o.price) as spent,
      avg(o.price)::numeric(10, 2) as average, max(o.state) as last_state,
      null::jsonb as address, array_agg('x'::text) as products
    from customer c join "order" o on o.customer_id = c.id group by c.id, c.region;
`;

withTempDir(({ createTempDir }) => {
  function projectOn(connectionString: string) {
    const project = setupTestDirectoryFromFixtures(
      createTempDir,
      'db-sign',
      'prisma.config.with-db.ts',
      {
        '{{DB_URL}}': connectionString,
        '    db: {':
          "    migrations: { dir: 'migrations', module: '@internal/postgres/migration' },\n    db: {",
      },
    );
    const contractPath = join(project.testDir, 'src/prisma/contract.json');
    mkdirSync(dirname(contractPath), { recursive: true });
    copyFileSync(VIEW_CONTRACT, contractPath);
    return project;
  }

  const signatures = (connectionString: string) =>
    withClient(connectionString, async (client) => {
      const { rows } = await client.query(
        `select to_regclass('prisma.signatures') is not null as signed_table, to_regclass('public.customer') is not null as customer`,
      );
      if (!rows[0].signed_table) return { customer: rows[0].customer, signed: 0 };
      const signed = await client.query("select 1 from prisma.signatures where space = 'app'");
      return { customer: rows[0].customer, signed: signed.rows.length };
    });

  describe.each(['view', 'materialized view'])('a contract that declares a %s', (kind) => {
    it(
      'is signed once the view returns the declared types',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withClient(connectionString, async (client) => {
            await client.query(TABLES_SQL);
            await client.query(viewSql(kind, 'count(*)::int4'));
          });
          const project = projectOn(connectionString);

          const refused = await runOnEngine(project, ['db', 'sign']);
          expect(refused.exitCode).not.toBe(0);
          expect(stripAnsi(refused.stderr).replace(/\s+/g, ' ')).toContain(
            'The contract column is "int8" and the database column is "integer".',
          );
          expect(await signatures(connectionString)).toEqual({ customer: true, signed: 0 });
          const verified = await runOnEngine(project, ['db', 'verify', '--schema-only', '--json']);
          expect(verified.exitCode).toBe(4);
          expect(verified.presented?.data).toMatchObject({
            spaces: [
              {
                issues: [{ path: ['database', 'public', 'customer_totals', 'column:orders'] }],
                warnings: [],
              },
            ],
          });

          await withClient(connectionString, async (client) => {
            await client.query(`drop ${kind} customer_totals`);
            await client.query(viewSql(kind, 'count(*)'));
          });
          const signed = await runOnEngine(project, ['db', 'sign']);
          expect(signed.exitCode, signed.stderr).toBe(0);
          const clean = await runOnEngine(project, ['db', 'verify']);
          expect(clean.exitCode, clean.stderr).toBe(0);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('a command that changes the database', () => {
    it(
      'neither signs nor changes a database that lacks the declared view',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = projectOn(connectionString);
          const planned = await runOnEngine(project, ['migration', 'plan', '--name', 'init']);
          expect(planned.exitCode, planned.stderr).toBe(0);
          for (const command of ['init', 'update', 'migrate']) {
            const run = await runOnEngine(project, ['db', command]);
            expect(run.exitCode, `db ${command}\n${run.stderr}`).not.toBe(0);
            expect(stripAnsi(run.stderr).replace(/\s+/g, ' '), `db ${command}`).toContain(
              'The database has no view "customer_totals".',
            );
            expect(await signatures(connectionString), `db ${command}`).toEqual({
              customer: false,
              signed: 0,
            });
          }
        });
      },
      timeouts.spinUpPpgDev,
    );

    it.each(['init', 'update'])(
      'db %s signs a database whose tables match only once the view matches too',
      async (command) => {
        await withDevDatabase(async ({ connectionString }) => {
          await withClient(connectionString, async (client) => {
            await client.query(TABLES_SQL);
            await client.query('drop table "order"');
            await client.query(viewOfDeclaredTableSql('1::int4'));
          });
          const project = projectOn(connectionString);
          const run = await runOnEngine(project, ['db', command]);
          expect(run.exitCode, run.stderr).not.toBe(0);
          expect(stripAnsi(run.stderr).replace(/\s+/g, ' ')).toContain(
            'The contract column is "int8" and the database column is "integer".',
          );
          expect(await signatures(connectionString)).toEqual({ customer: true, signed: 0 });

          await withClient(connectionString, async (client) => {
            await client.query('drop view customer_totals');
            await client.query(viewOfDeclaredTableSql('1::int8'));
          });
          const signed = await runOnEngine(project, ['db', command]);
          expect(signed.exitCode, signed.stderr).toBe(0);
          expect(await signatures(connectionString)).toEqual({ customer: true, signed: 1 });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
