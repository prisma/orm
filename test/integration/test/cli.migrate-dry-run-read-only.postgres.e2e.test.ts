/**
 * `db migrate --dry-run` needs only to read the database, so CI can preview a deploy with a
 * connection whose role may read and not write.
 */

import { timeouts, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  appSignature,
  ledgerLength,
  type PolicyProject,
  planTo,
  setupPolicyProject,
} from './utils/database-policies-journey';
import { parseJsonOutput, runMigrate, sql } from './utils/journey-test-helpers';

/**
 * Runs `fn` as a role that may read Prisma's own tables, in the schema `prisma`, and nothing else:
 * not the application's tables, and no write. The dev database serves every connection from one
 * session, so the role set here is the one each command connects as.
 */
async function asReadOnlyRole(connection: string, fn: () => Promise<void>): Promise<void> {
  await sql(connection, 'create role preview_reader nologin');
  await sql(connection, 'grant usage on schema prisma to preview_reader');
  await sql(connection, 'grant select on all tables in schema prisma to preview_reader');
  await sql(connection, 'set role preview_reader');
  try {
    await fn();
  } finally {
    await sql(connection, 'reset role');
  }
}

withTempDir(({ createTempDir }) => {
  describe('db migrate --dry-run with a role that may only read (PostgreSQL)', () => {
    it(
      'previews the migrations a deploy would run, with a role that may read only Prisma tables',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project: PolicyProject = setupPolicyProject(
            'postgres',
            createTempDir(),
            connectionString,
          );
          const base = await planTo(project, 'base', 'initial');
          const migrated = await runMigrate(project.ctx);
          expect(migrated.exitCode, `db migrate: ${migrated.stderr}`).toBe(0);
          await planTo(project, 'next', 'add-name');
          const ledgerBefore = await ledgerLength(project);

          await asReadOnlyRole(connectionString, async () => {
            await expect(
              sql(connectionString, "delete from prisma.signatures where space = 'app'"),
            ).rejects.toThrow(/permission denied/);
            await expect(sql(connectionString, 'select * from public."user"')).rejects.toThrow(
              /permission denied/,
            );

            const preview = await runMigrate(project.ctx, ['--dry-run', '--json']);
            expect(preview.exitCode, `dry run: ${preview.stdout}\n${preview.stderr}`).toBe(0);
            expect(
              parseJsonOutput<{ readonly migrations: readonly { readonly from?: string }[] }>(
                preview,
              ).migrations,
            ).toEqual([expect.objectContaining({ from: base })]);
          });

          expect((await appSignature(project))?.storageHash).toBe(base);
          expect(await ledgerLength(project)).toBe(ledgerBefore);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
