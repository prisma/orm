import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import supabasePack from '@internal/extension-supabase/pack';
import { storageHashHex } from '@internal/framework-components/control';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import type { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { applyHostedChanges } from '../../../packages/3-extensions/supabase/test/fixtures/supabase-reference/apply-hosted-changes';
import { setUpSupabaseMockSchema } from '../../../packages/3-extensions/supabase/test/fixtures/supabase-reference/set-up-mock-schema';
import {
  runMigrationFile,
  runOnEngine,
  setupTestDirectoryFromFixtures,
  withTempDir,
} from './utils/cli-test-helpers';

const TIMEOUT = timeouts.spinUpPpgDev * 2 + timeouts.typeScriptCompilation;

function supabaseHeadHash(): string {
  const space = supabasePack.contractSpace;
  if (space === undefined) throw new Error('supabasePack must declare a contractSpace');
  return space.headRef.hash;
}

async function signedHashes(connectionString: string): Promise<Record<string, string>> {
  return withClient(connectionString, async (client) => {
    const { rows } = await client.query<{ space: string; core_hash: string }>(
      "SELECT space, core_hash FROM prisma.signatures WHERE space IN ('app', 'supabase')",
    );
    return Object.fromEntries(rows.map((row) => [row.space, row.core_hash]));
  });
}

async function platformSchema(client: Client) {
  const columns = await client.query(
    "SELECT table_schema, table_name, column_name, data_type FROM information_schema.columns WHERE table_schema IN ('auth', 'storage') ORDER BY 1, 2, 3",
  );
  const indexes = await client.query(
    "SELECT schemaname, indexname, indexdef FROM pg_indexes WHERE schemaname IN ('auth', 'storage') ORDER BY 1, 2",
  );
  return { columns: columns.rows, indexes: indexes.rows };
}

withTempDir(({ createTempDir }) => {
  describe("a hosted Supabase project whose tables differ from the extension's contract", () => {
    async function setUpProject(connectionString: string) {
      await withClient(connectionString, async (client) => {
        await setUpSupabaseMockSchema(client);
        await applyHostedChanges(client);
      });
      const project = setupTestDirectoryFromFixtures(
        createTempDir,
        'supabase-platform',
        'prisma.config.with-db.ts',
        { '{{DB_URL}}': connectionString },
      );
      const run = async (...argv: string[]) => runOnEngine(project, argv);
      const succeed = async (...argv: string[]) => {
        const result = await run(...argv);
        expect(result.exitCode, `${argv.join(' ')}: ${result.stdout}${result.stderr}`).toBe(0);
        return result;
      };
      await succeed('contract', 'emit');
      return { project, run, succeed };
    }

    it(
      'db migrate, from no signature, changes only the application, and db verify and db sign pass',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const { project, succeed } = await setUpProject(connectionString);
          const platformBefore = await withClient(connectionString, platformSchema);

          await succeed('migration', 'plan', '--name', 'initial');
          const appMigrations = join(project.testDir, 'migrations', 'app');
          const migration = readdirSync(appMigrations).find((name) => name.endsWith('_initial'));
          const migrationFile = join(appMigrations, migration ?? '', 'migration.ts');
          const emitted = await runMigrationFile(migrationFile, [], project.testDir);
          expect(emitted.exitCode, emitted.stderr).toBe(0);

          await succeed('db', 'migrate');
          expect(await withClient(connectionString, platformSchema)).toEqual(platformBefore);
          expect(await signedHashes(connectionString)).toEqual({
            app: expect.any(String),
            supabase: supabaseHeadHash(),
          });

          const verify = await succeed('db', 'verify');
          const output = verify.stdout + verify.stderr;
          expect(output).toContain('Schema warnings');
          expect(output).toContain('database/storage/iceberg_tables');
          expect(output).toContain('database/storage/objects/index:bucketid_objname');

          const { envelope } = await succeed('db', 'verify', '--json');
          expect(envelope).toMatchObject({
            ok: true,
            result: {
              outcome: 'match',
              spaces: expect.arrayContaining([
                expect.objectContaining({
                  spaceId: 'supabase',
                  issues: [],
                  warnings: expect.arrayContaining([
                    expect.objectContaining({ path: ['database', 'storage', 'iceberg_tables'] }),
                  ]),
                }),
              ]),
            },
          });

          await succeed('db', 'sign');
        });
      },
      TIMEOUT,
    );

    it(
      'db init and then db verify --schema-only pass and list the differences',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const { succeed } = await setUpProject(connectionString);

          await succeed('db', 'init');
          const verify = await succeed('db', 'verify', '--schema-only');
          expect(verify.stdout + verify.stderr).toContain('iceberg_tables');
        });
      },
      TIMEOUT,
    );

    it(
      'db sign signs both spaces of a database that has no signature',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const { succeed } = await setUpProject(connectionString);
          await succeed('db', 'init');
          const signed = await signedHashes(connectionString);
          await withClient(connectionString, (client) =>
            client.query("DELETE FROM prisma.signatures WHERE space IN ('app', 'supabase')"),
          );
          expect(await signedHashes(connectionString)).toEqual({});

          await succeed('db', 'sign');

          expect(await signedHashes(connectionString)).toEqual({
            app: signed['app'],
            supabase: supabaseHeadHash(),
          });
        });
      },
      TIMEOUT,
    );

    it(
      'contract emit replaces the stored copy that an earlier version of the extension wrote, and db verify and db sign then pass',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const { project, run, succeed } = await setUpProject(connectionString);
          await succeed('db', 'init');
          const storedCopy = join(
            project.testDir,
            'migrations/snapshots',
            storageHashHex(supabaseHeadHash()),
            'contract.json',
          );
          const current = readFileSync(storedCopy, 'utf8');
          const earlier = current.replace(
            '"defaultControlPolicy":"observed"',
            '"defaultControlPolicy":"external"',
          );
          expect(earlier).not.toBe(current);
          writeFileSync(storedCopy, earlier);

          expect((await run('db', 'verify')).exitCode).toBe(4);
          const refused = await run('db', 'sign');
          expect(refused.exitCode, refused.stdout + refused.stderr).toBe(2);

          await succeed('contract', 'emit');
          expect(readFileSync(storedCopy, 'utf8')).toBe(current);
          await succeed('db', 'verify');
          await succeed('db', 'sign');
        });
      },
      TIMEOUT,
    );
  });
});
