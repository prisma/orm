/**
 * The database's policies on PostgreSQL live in `prisma.config`, apart from every space's signature in `prisma.signatures`. The commands read them from there: a database with policies and no application signature keeps them, a command that does not use them needs no access to `prisma.config`, and policies the role may not read or that are not valid are reported as the database's policies, naming `prisma.config`.
 */

import { timeouts, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  errorOf,
  MIGRATE_ONLY_DECLARED,
  type PolicyProject,
  planTo,
  setupPolicyProject,
  writeContract,
  writePolicyRef,
} from './utils/database-policies-journey';
import {
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationStatus,
  sql,
} from './utils/journey-test-helpers';

/** Migrates to the base contract and records `change: [migrate]`, returning the base contract's hash. */
async function migrationsOnlyDatabase(project: PolicyProject): Promise<string> {
  const base = await planTo(project, 'base', 'initial');
  const migrated = await runMigrate(project.ctx);
  expect(migrated.exitCode, `db migrate: ${migrated.stdout}\n${migrated.stderr}`).toBe(0);
  await writePolicyRef(project, 'production', base, MIGRATE_ONLY_DECLARED);
  const recorded = await runMigrate(project.ctx, ['--to', 'production', '--permit-policy-change']);
  expect(recorded.exitCode, `policy-only run: ${recorded.stdout}\n${recorded.stderr}`).toBe(0);
  return base;
}

/**
 * Runs `fn` as a role that may read only `tables` of Prisma's own tables. The dev database serves every connection from one session, so the role set here is the one each command connects as.
 */
async function asRoleReading(
  connection: string,
  tables: readonly string[],
  fn: () => Promise<void>,
): Promise<void> {
  await sql(connection, 'create role limited_reader nologin');
  await sql(connection, 'grant usage on schema prisma, public to limited_reader');
  if (tables.length > 0) {
    await sql(
      connection,
      `grant select on ${tables.map((table) => `prisma.${table}`).join(', ')} to limited_reader`,
    );
  }
  await sql(connection, 'grant select on all tables in schema public to limited_reader');
  await sql(connection, 'set role limited_reader');
  try {
    await fn();
  } finally {
    await sql(connection, 'reset role');
  }
}

withTempDir(({ createTempDir }) => {
  const withProject = (fn: (project: PolicyProject) => Promise<void>) =>
    withDevDatabase(({ connectionString }) =>
      fn(setupPolicyProject('postgres', createTempDir(), connectionString)),
    );

  describe('the policies in prisma.config (PostgreSQL)', () => {
    it(
      'keeps the policies of a database with no application signature: db init, db update and db sign are refused',
      async () => {
        await withProject(async (project) => {
          await migrationsOnlyDatabase(project);
          await sql(project.connection, "delete from prisma.signatures where space = 'app'");
          writeContract(project, 'next');
          expect((await runContractEmit(project.ctx)).exitCode).toBe(0);

          const initDryRun = await runDbInit(project.ctx, ['--dry-run', '--json']);
          const init = await runDbInit(project.ctx, ['--json']);
          const update = await runDbUpdate(project.ctx, ['--json']);
          const sign = await runDbSign(project.ctx, ['--json']);

          expect({
            initDryRun: errorOf(initDryRun),
            init: errorOf(init),
            update: errorOf(update),
            sign: errorOf(sign),
          }).toMatchObject({
            initDryRun: {
              code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
              why: 'The database records change: migrate, so db init may not move it.',
            },
            init: {
              code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
              why: 'The database records change: migrate, so db init may not move it.',
            },
            update: {
              code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
              why: 'The database records change: migrate, so db update may not move it.',
            },
            sign: {
              code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
              why: 'The database records change: migrate, so db sign may not sign it.',
            },
          });
          const advice = [initDryRun, init, update, sign].map(
            (run) => `${run.stdout}${run.stderr}`,
          );
          for (const text of advice) {
            expect(text).not.toMatch(/--force|--permit-policy-change|db sign </);
            expect(text).toContain(
              "This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database",
            );
          }
          const signatures = await sql(project.connection, 'select space from prisma.signatures');
          expect(signatures.rows).toEqual([{ space: '_prisma' }]);
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'runs db verify for a role that may read prisma.signatures and not prisma.config',
      async () => {
        await withProject(async (project) => {
          await migrationsOnlyDatabase(project);

          await asRoleReading(project.connection, ['signatures'], async () => {
            const verified = await runDbVerify(project.ctx, ['--json']);
            expect(verified.exitCode, `db verify: ${verified.stdout}\n${verified.stderr}`).toBe(0);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      "tells a role that may read none of Prisma's tables that it lacks the grant, not that the database is unsigned",
      async () => {
        await withProject(async (project) => {
          await migrationsOnlyDatabase(project);

          await asRoleReading(project.connection, [], async () => {
            const verified = await runDbVerify(project.ctx, ['--json']);
            expect(errorOf(verified)).toMatchObject({
              code: 'CONTRACT.SIGNATURE_READ_FAILED',
              summary: 'Could not read the contract signature',
              why: expect.stringContaining(
                'The role that runs this command may not read the table prisma.signatures',
              ),
              nextActions: [
                {
                  kind: 'user-choice',
                  label:
                    'Grant the role that runs this command SELECT on the table prisma.signatures, or run the command as a role that has it.',
                },
              ],
            });
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'refuses db migrate for a role that may not read prisma.config, naming the policies',
      async () => {
        await withProject(async (project) => {
          await migrationsOnlyDatabase(project);
          await planTo(project, 'next', 'add-name');

          await asRoleReading(
            project.connection,
            ['signatures', 'ledger', 'contract'],
            async () => {
              const migrated = await runMigrate(project.ctx, ['--json']);
              expect(errorOf(migrated)).toMatchObject({
                code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
                why: expect.stringContaining('may not read the table prisma.config'),
                nextActions: [
                  {
                    kind: 'user-choice',
                    label:
                      'Grant the role that runs this command SELECT on the table prisma.config, or run the command as a role that has it.',
                  },
                ],
                meta: { databaseConfigLocation: 'the table prisma.config' },
              });
            },
          );
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'tells a role that may not read prisma.config the missing grant in migration status',
      async () => {
        await withProject(async (project) => {
          await migrationsOnlyDatabase(project);

          await asRoleReading(
            project.connection,
            ['signatures', 'ledger', 'contract'],
            async () => {
              const status = await runMigrationStatus(project.ctx, [
                '--to',
                'production',
                '--json',
              ]);
              expect(status.exitCode, `migration status: ${status.stdout}\n${status.stderr}`).toBe(
                0,
              );
              expect(status.presented?.diagnostics).toMatchObject([
                {
                  code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
                  severity: 'warn',
                  why: "The role that runs this command may not read the table prisma.config, which records the database's policies.",
                  nextActions: [
                    {
                      kind: 'user-choice',
                      label:
                        'Grant the role that runs this command SELECT on the table prisma.config, or run the command as a role that has it.',
                    },
                  ],
                  meta: { databaseConfigLocation: 'the table prisma.config' },
                },
              ]);
            },
          );
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'reports policies in prisma.config that are not valid as corrupt, naming prisma.config',
      async () => {
        await withProject(async (project) => {
          await migrationsOnlyDatabase(project);
          await planTo(project, 'next', 'add-name');
          await sql(project.connection, `update prisma.config set policies = '"strict"'::jsonb`);

          const migrated = await runMigrate(project.ctx, ['--json']);

          expect(errorOf(migrated)).toMatchObject({
            code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
            summary: "The database's policies are not valid",
            why: expect.stringContaining(
              'The policies the database records are not a valid policy declaration',
            ),
            nextActions: [
              {
                kind: 'user-choice',
                label:
                  'Ask whoever owns this database to correct the policies recorded in the table prisma.config. Do not delete them: the database would then read as having the default policies.',
              },
            ],
            meta: { databaseConfigLocation: 'the table prisma.config' },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
