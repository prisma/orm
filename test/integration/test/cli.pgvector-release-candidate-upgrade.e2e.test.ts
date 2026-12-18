import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  runMigrationFile,
  runOnEngine,
  setupTestDirectoryFromFixtures,
  withTempDir,
} from './utils/cli-test-helpers';

/** The head the release candidates' pgvector contract space left in a database's signature row. */
const PGVECTOR_RC_HEAD = 'c813e7b2ab6a2be80a4828441d01e59862909c202cb5a5c664690c3ce56533e9';
const PGVECTOR_RC_SNAPSHOT = join(
  __dirname,
  '../../../examples/prisma-8-demo/migrations/snapshots',
  PGVECTOR_RC_HEAD,
);

/** The application's contract: a `user` table with a `vector(3)` column, and `extension vector {}` once the project upgrades. */
function contractSource(declaresVector: boolean): string {
  return `import { int4Column } from '@internal/adapter-postgres/column-types';
import { vector } from '@internal/extension-pgvector/column-types';
import pgvector from '@internal/extension-pgvector/pack';
import {
  defineContract,
  extension,
  field,
  model,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';

export const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  extensions: { pgvector },
  models: {
    User: model('User', {
      fields: {
        id: field.column(int4Column).id(),
        embedding: field.column(vector(3)),
      },
    }).sql({ table: 'user' }),
  },
  entities: [${declaresVector ? "extension('vector')" : ''}],
});
`;
}

function documentOf(run: { readonly envelope: unknown }): Record<string, unknown> | undefined {
  const envelope = run.envelope as
    | { readonly ok: true; readonly result: Record<string, unknown> }
    | { readonly ok: false; readonly error: Record<string, unknown> }
    | undefined;
  if (envelope === undefined) return undefined;
  return envelope.ok ? envelope.result : envelope.error;
}

/**
 * A database a release candidate set up with the pgvector pack has `vector` installed and a signature row for the pack's space, and the project has the space's pinned folder and snapshot. The upgrade is the application's usual commands: declare `extension vector {}`, `contract emit` removes the pinned folder, `migration plan` and `db migrate` apply a migration whose create is skipped, the apply removes the pgvector row, and `db verify` passes.
 */
withTempDir(({ createTempDir }) => {
  describe('upgrading a release-candidate database that the pgvector pack installed vector in', () => {
    it(
      'keeps the extension, removes the pinned folder and the pack row, and verifies',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setupTestDirectoryFromFixtures(
            createTempDir,
            'extension-packs',
            'prisma.config.with-db.ts',
            { '{{DB_URL}}': connectionString },
          );
          const contractPath = join(project.testDir, 'contract.ts');
          writeFileSync(contractPath, contractSource(false));
          const run = (...argv: string[]) =>
            runOnEngine(project, [...argv, '--json', '--no-color']);

          await withClient(connectionString, async (client) => {
            await client.query('CREATE EXTENSION vector');
            await client.query(
              'CREATE TABLE "user" (id integer NOT NULL, embedding vector(3) NOT NULL, PRIMARY KEY (id))',
            );
            await client.query(`INSERT INTO "user" (id, embedding) VALUES (1, '[1,2,3]')`);
          });
          expect((await run('contract', 'emit')).exitCode).toBe(0);
          const sign = await run('db', 'sign', '--advance-ref', 'db');
          expect(sign.exitCode, sign.stderr).toBe(0);

          const migrationsDir = join(project.testDir, 'migrations');
          mkdirSync(join(migrationsDir, 'pgvector', 'refs'), { recursive: true });
          writeFileSync(
            join(migrationsDir, 'pgvector', 'refs', 'head.json'),
            `${JSON.stringify({ formatVersion: 1, hash: PGVECTOR_RC_HEAD, invariants: [] }, null, 2)}\n`,
          );
          cpSync(PGVECTOR_RC_SNAPSHOT, join(migrationsDir, 'snapshots', PGVECTOR_RC_HEAD), {
            recursive: true,
          });
          await withClient(connectionString, (client) =>
            client.query(
              'INSERT INTO prisma.signatures (space, core_hash, profile_hash) VALUES ($1, $2, $2)',
              ['pgvector', PGVECTOR_RC_HEAD],
            ),
          );

          writeFileSync(contractPath, contractSource(true));
          const emit = await run('contract', 'emit');
          expect({
            exitCode: emit.exitCode,
            removed: documentOf(emit)?.['removedSpaceFolders'],
            folderLeft: existsSync(join(migrationsDir, 'pgvector')),
          }).toEqual({
            exitCode: 0,
            removed: [{ spaceId: 'pgvector', path: join(migrationsDir, 'pgvector') }],
            folderLeft: false,
          });

          const plan = await run('migration', 'plan', '--name', 'declare-vector');
          expect(plan.exitCode, JSON.stringify(documentOf(plan))).toBe(0);
          const written = await runMigrationFile(
            join(project.testDir, String(documentOf(plan)?.['path']), 'migration.ts'),
            [],
            project.testDir,
          );
          expect(written.exitCode, written.stderr).toBe(0);

          const migrate = await run('db', 'migrate');
          expect({
            exitCode: migrate.exitCode,
            removed: documentOf(migrate)?.['removedSignatures'],
          }).toEqual({
            exitCode: 0,
            removed: [{ spaceId: 'pgvector', storageHash: PGVECTOR_RC_HEAD }],
          });
          await withClient(connectionString, async (client) => {
            const rows = await client.query<{ space: string }>(
              "SELECT space FROM prisma.signatures WHERE space <> '_prisma' ORDER BY space",
            );
            const extension = await client.query<{ schema: string }>(
              "SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector'",
            );
            const users = await client.query<{ id: number; embedding: string }>(
              'SELECT id, embedding::text AS embedding FROM "user"',
            );
            expect({
              spaces: rows.rows.map((row) => row.space),
              vectorIn: extension.rows.map((row) => row.schema),
              users: users.rows,
            }).toEqual({
              spaces: ['app'],
              vectorIn: ['public'],
              users: [{ id: 1, embedding: '[1,2,3]' }],
            });
          });

          const verify = await run('db', 'verify');
          expect(verify.exitCode, verify.stdout).toBe(0);
        });
      },
      timeouts.spinUpPpgDev * 2,
    );
  });
});
