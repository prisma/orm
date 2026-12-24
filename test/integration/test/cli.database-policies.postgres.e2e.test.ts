/**
 * Database policies on PostgreSQL alone: a database that changes only through migrations, whose
 * signature is outside the migration graph, is told to author migrations rather than run `db update`.
 */

import { readFileSync, rmSync } from 'node:fs';
import { writeRef } from '@internal/migration-tools/refs';
import { createPostgresControlClient } from '@internal/postgres/control';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import { errorOf, MIGRATE_ONLY_DECLARED } from './utils/database-policies-journey';
import {
  engineDiagnostics,
  getLatestMigrationDir,
  type JourneyContext,
  planMigrationAndSelfEmit,
  runContractEmit,
  runMigrate,
  runMigrationStatus,
  setupJourney,
  swapContract,
} from './utils/journey-test-helpers';

function migrationTo(ctx: JourneyContext, dirName: string): string {
  const manifest = JSON.parse(
    readFileSync(join(ctx.testDir, 'migrations', 'app', dirName, 'migration.json'), 'utf-8'),
  ) as { readonly to: string };
  return manifest.to;
}

withTempDir(({ createTempDir }) => {
  describe('database policies (PostgreSQL only)', () => {
    it(
      'leads to the branch, and gives only the migrations recovery last, for a migrations-only database with a migration this checkout lacks',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
          const initialHash = migrationTo(ctx, getLatestMigrationDir(ctx)!);
          expect((await runMigrate(ctx, ['--advance-ref', 'db'])).exitCode).toBe(0);

          swapContract(ctx, 'contract-additive');
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'add-name'])).exitCode).toBe(0);
          const deleted = getLatestMigrationDir(ctx)!;
          const signatureHash = migrationTo(ctx, deleted);
          expect((await runMigrate(ctx, ['--no-advance-ref'])).exitCode).toBe(0);
          await writeRef(join(ctx.testDir, 'migrations', 'app', 'refs'), 'production', {
            hash: signatureHash,
            invariants: [],
            policies: MIGRATE_ONLY_DECLARED,
          });
          const recorded = await runMigrate(ctx, [
            '--to',
            'production',
            '--permit-policy-change',
            '--no-advance-ref',
          ]);
          expect(recorded.exitCode, `${recorded.stdout}\n${recorded.stderr}`).toBe(0);

          rmSync(join(ctx.testDir, 'migrations', 'app', deleted), { recursive: true, force: true });
          rmSync(join(ctx.testDir, 'migrations', 'app', 'refs', 'production.json'));
          swapContract(ctx, 'contract-phone');
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'add-phone'])).exitCode).toBe(0);
          const targetHash = migrationTo(ctx, getLatestMigrationDir(ctx)!);

          const drift = await runMigrate(ctx, ['--json']);
          const status = await runMigrationStatus(ctx, ['--json']);

          const recovery = `Only if ${deleted} was planned again under another name, or deleted on purpose: this database's change policy permits only migrations. Author migrations that bring it back onto the graph: one from ${initialHash} to its current contract, then one from there to ${targetHash}. Commit them and deploy again.`;
          expect(errorOf(drift)).toEqual({
            code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
            severity: 'error',
            docsUrl:
              'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.SIGNATURE_NOT_IN_GRAPH',
            summary: 'The database has a migration that this checkout does not have',
            why: `The database applied ${deleted}, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. Its contract signature names ${signatureHash}, which no migration in migrations/app starts or ends at. The last contract it reached that is in the migration graph here is ${initialHash}.`,
            nextActions: [
              { kind: 'run-command', label: 'Fetch every branch', command: 'git fetch --all' },
              {
                kind: 'run-command',
                label:
                  'Find the branch that has it (if git finds nothing, ask whoever deployed it)',
                command: `git log --all --source --oneline -- migrations/app/${deleted}`,
              },
              { kind: 'user-choice', label: expect.stringContaining("keep both sides' changes") },
              {
                kind: 'run-command',
                label: expect.stringContaining('copy your data changes into its migration.ts'),
                command: `prisma-test migration plan --from ${deleted} --name <name>`,
              },
              { kind: 'user-choice', label: recovery },
            ],
            meta: {
              spaceId: 'app',
              signature: { storageHash: signatureHash },
              targetHash,
              change: ['migrate'],
              lastGraphHash: initialHash,
              missingMigrations: [deleted],
            },
          });
          const { summary, why, nextActions, meta } = errorOf(drift);
          expect(engineDiagnostics(status)).toMatchObject([
            { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', summary, why, nextActions, meta },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'reports a signature outside the graph before a mismatching ref, through db migrate and the control API alike',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
          expect((await runMigrate(ctx, ['--advance-ref', 'db'])).exitCode).toBe(0);
          swapContract(ctx, 'contract-additive');
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'add-name'])).exitCode).toBe(0);
          const deleted = getLatestMigrationDir(ctx)!;
          expect((await runMigrate(ctx, ['--no-advance-ref'])).exitCode).toBe(0);
          rmSync(join(ctx.testDir, 'migrations', 'app', deleted), { recursive: true, force: true });
          swapContract(ctx, 'contract-phone');
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect((await planMigrationAndSelfEmit(ctx, ['--name', 'add-phone'])).exitCode).toBe(0);
          const targetHash = migrationTo(ctx, getLatestMigrationDir(ctx)!);
          const production = {
            hash: targetHash,
            invariants: [],
            policies: MIGRATE_ONLY_DECLARED,
          };
          await writeRef(join(ctx.testDir, 'migrations', 'app', 'refs'), 'production', production);

          const throughCli = await runMigrate(ctx, ['--to', 'production', '--json']);
          const client = createPostgresControlClient({ connection: connectionString });
          const throughControlApi = await client
            .migrate({
              contract: JSON.parse(
                readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'),
              ),
              migrationsDir: join(ctx.testDir, 'migrations'),
              invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
              target: { kind: 'ref', ref: { name: 'production', ...production } },
            })
            .finally(() => client.close());

          expect({
            cli: errorOf(throughCli)['code'],
            controlApi: throughControlApi.ok ? undefined : throughControlApi.failure.code,
          }).toEqual({
            cli: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
            controlApi: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
          });
          expect(errorOf(throughCli)['nextActions']).toMatchObject([
            { command: 'git fetch --all' },
            { command: expect.stringMatching(/^git log /) },
            { label: expect.stringContaining("keep both sides' changes") },
            {
              label: expect.stringContaining('migration ref set production <new migration>'),
              command: expect.stringMatching(/ migration plan --from /),
            },
            {
              label: expect.stringContaining(
                'production declares that its database changes only through migrations. Author migrations',
              ),
            },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
