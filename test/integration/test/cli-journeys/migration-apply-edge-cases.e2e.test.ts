/**
 * Migration Apply Edge Cases (migrated from cli.migration-apply.e2e.test.ts)
 *
 * Covers apply edge cases not exercised by Journeys B and C:
 * - No planned migration path (contract changed without planning)
 * - Resume from last successful migration after partial failure
 * - Single destructive migration (drop column)
 * - Multiple migrations including destructive in DAG order
 */

import { timeouts } from '@repo/test-utils';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbVerify,
  runMigrate,
  setupJourney,
  sql,
  swapContract,
  useDevDatabase,
} from '../utils/journey-test-helpers';

withTempDir(({ createTempDir }) => {
  // ---------------------------------------------------------------------------
  // No planned migration path
  // ---------------------------------------------------------------------------
  describe('Migration Apply: no planned migration path', () => {
    const db = useDevDatabase();

    it(
      'fails when contract changed without planning a new migration',
      async () => {
        const ctx: JourneyContext = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
        });

        // Setup: emit → plan → apply initial migration
        const emit0 = await runContractEmit(ctx);
        expect(emit0.exitCode, 'emit base').toBe(0);
        const plan0 = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
        expect(plan0.exitCode, 'plan initial').toBe(0);
        const apply0 = await runMigrate(ctx);
        expect(apply0.exitCode, 'apply initial').toBe(0);

        // Swap contract and re-emit WITHOUT planning
        swapContract(ctx, 'contract-additive');
        const emit1 = await runContractEmit(ctx);
        expect(emit1.exitCode, 'emit additive').toBe(0);

        // Apply with no planned edge for the new contract → failure
        const apply1 = await runMigrate(ctx, ['--json']);
        expect(apply1.exitCode, 'apply fails').toBe(2);
        const output = stripAnsi(apply1.stdout);
        expect(output, 'error mentions no path').toMatch(
          /no.*path|no.*migration|not.*found|cannot.*resolve/i,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  // ---------------------------------------------------------------------------
  // Resume after partial failure
  // ---------------------------------------------------------------------------
  describe('Migration Apply: resume after partial failure', () => {
    const db = useDevDatabase();

    it(
      'resumes from last successful migration after unique constraint violation',
      async () => {
        const ctx: JourneyContext = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
        });

        // Plan and apply initial migration (creates user table with id + email)
        const emit0 = await runContractEmit(ctx);
        expect(emit0.exitCode, 'emit base').toBe(0);
        const plan0 = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
        expect(plan0.exitCode, 'plan initial').toBe(0);
        const apply0 = await runMigrate(ctx, ['--json']);
        expect(apply0.exitCode, 'apply initial').toBe(0);

        const firstResult = parseJsonOutput<{
          migrations: readonly unknown[];
          signature: { storageHash: string };
        }>(apply0);
        expect(firstResult.migrations, 'applied 1').toHaveLength(1);

        // Insert rows with duplicate emails
        await sql(
          db.connectionString,
          `INSERT INTO "user" (id, email) VALUES (1, 'dup@example.com'), (2, 'dup@example.com')`,
        );

        // Plan migration that adds a unique constraint on email
        swapContract(ctx, 'contract-unique-email');
        const emit1 = await runContractEmit(ctx);
        expect(emit1.exitCode, 'emit unique-email').toBe(0);
        const plan1 = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'add-unique-email',
          '--from',
          latestMigrationDirName(ctx),
        ]);
        expect(plan1.exitCode, 'plan add-unique-email').toBe(0);

        // Apply fails because duplicate emails violate the unique constraint
        const applyFail = await runMigrate(ctx, ['--json']);
        expect(applyFail.exitCode, 'apply fails on duplicate key').toBe(2);

        // Signature stays at the first migration's target hash
        const signature = await sql(
          db.connectionString,
          'SELECT core_hash FROM prisma.signatures WHERE space = $1',
          ['app'],
        );
        expect(signature.rows[0]?.['core_hash'], 'signature unchanged after failure').toBe(
          firstResult.signature.storageHash,
        );

        // Fix: deduplicate emails
        await sql(
          db.connectionString,
          `UPDATE "user" SET email = 'unique@example.com' WHERE id = 2`,
        );

        // Resume: apply succeeds now that duplicates are resolved
        const applyResume = await runMigrate(ctx, ['--json']);
        expect(applyResume.exitCode, 'resume succeeds').toBe(0);

        const resumeResult = parseJsonOutput<{
          migrations: readonly unknown[];
          signature: { storageHash: string };
        }>(applyResume);
        expect(resumeResult.migrations, 'applied 1 on resume').toHaveLength(1);
        expect(resumeResult.signature.storageHash, 'signature advanced').not.toBe(
          firstResult.signature.storageHash,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  // ---------------------------------------------------------------------------
  // Destructive apply (single drop-column)
  // ---------------------------------------------------------------------------
  describe('Migration Apply: destructive (drop column)', () => {
    const db = useDevDatabase();

    it(
      'applies a migration that drops a column and verifies schema',
      async () => {
        const ctx: JourneyContext = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
        });

        // Plan and apply initial migration
        const emit0 = await runContractEmit(ctx);
        expect(emit0.exitCode, 'emit base').toBe(0);
        const plan0 = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
        expect(plan0.exitCode, 'plan initial').toBe(0);
        const apply0 = await runMigrate(ctx);
        expect(apply0.exitCode, 'apply initial').toBe(0);

        // Verify email column exists before drop
        const colsBefore = await sql(
          db.connectionString,
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'user' AND column_name = 'email'`,
        );
        expect(colsBefore.rows.length, 'email exists before drop').toBe(1);

        // Plan destructive migration (removes email column)
        swapContract(ctx, 'contract-destructive');
        const emit1 = await runContractEmit(ctx);
        expect(emit1.exitCode, 'emit destructive').toBe(0);
        const plan1 = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'drop-email',
          '--from',
          latestMigrationDirName(ctx),
          '--delete',
          'User.email',
        ]);
        expect(plan1.exitCode, 'plan drop-email').toBe(0);

        // Apply destructive migration
        const apply1 = await runMigrate(ctx, ['--json']);
        expect(apply1.exitCode, 'apply destructive').toBe(0);

        const result = parseJsonOutput<{
          mode: string;
          migrations: readonly unknown[];
          signature: { storageHash: string };
        }>(apply1);
        expect(result.mode, 'applied, not planned').toBe('apply');
        expect(result.migrations, 'applied 1').toHaveLength(1);

        // Verify email column no longer exists
        const colsAfter = await sql(
          db.connectionString,
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'user' AND column_name = 'email'`,
        );
        expect(colsAfter.rows.length, 'email removed after drop').toBe(0);

        // Verify signature updated
        const signature = await sql(
          db.connectionString,
          'SELECT core_hash FROM prisma.signatures WHERE space = $1',
          ['app'],
        );
        expect(signature.rows[0]?.['core_hash'], 'signature matches result').toBe(
          result.signature.storageHash,
        );

        // db verify passes
        const verify = await runDbVerify(ctx);
        expect(verify.exitCode, 'db verify passes').toBe(0);
      },
      timeouts.spinUpPpgDev,
    );
  });

  // ---------------------------------------------------------------------------
  // Multiple migrations including destructive (batch apply)
  // ---------------------------------------------------------------------------
  describe('Migration Apply: multi-step with destructive', () => {
    const db = useDevDatabase();

    it(
      'applies three migrations (create → add column → drop column) in one batch',
      async () => {
        const ctx: JourneyContext = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
        });

        // Migration 1: create user table (id + email)
        const emit0 = await runContractEmit(ctx);
        expect(emit0.exitCode, 'emit base').toBe(0);
        const plan0 = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
        expect(plan0.exitCode, 'plan initial').toBe(0);

        // Migration 2: add name column
        swapContract(ctx, 'contract-additive');
        const emit1 = await runContractEmit(ctx);
        expect(emit1.exitCode, 'emit additive').toBe(0);
        const plan1 = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'add-name',
          '--from',
          latestMigrationDirName(ctx),
        ]);
        expect(plan1.exitCode, 'plan add-name').toBe(0);

        // Migration 3: drop email column (destructive)
        swapContract(ctx, 'contract-destructive');
        const emit2 = await runContractEmit(ctx);
        expect(emit2.exitCode, 'emit destructive').toBe(0);
        const plan2 = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'drop-email',
          '--from',
          latestMigrationDirName(ctx),
          '--delete',
          'User.email',
          '--delete',
          'User.name',
        ]);
        expect(plan2.exitCode, 'plan drop-email').toBe(0);

        // Batch apply all three from empty DB
        const apply = await runMigrate(ctx, ['--json']);
        expect(apply.exitCode, 'batch apply').toBe(0);

        const result = parseJsonOutput<{
          mode: string;
          migrations: readonly { dirName: string; operationsExecuted?: number }[];
        }>(apply);
        expect(result.mode, 'applied, not planned').toBe('apply');
        expect(result.migrations, 'applied 3').toHaveLength(3);
        expect(
          result.migrations.every((migration) => migration.operationsExecuted !== undefined),
          'each entry reports the operations it executed',
        ).toBe(true);

        // Verify final schema: user table has id only (email dropped, name was never in destructive)
        const cols = await sql(
          db.connectionString,
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'user'
           ORDER BY ordinal_position`,
        );
        const columnNames = cols.rows.map((r) => r['column_name']);
        expect(columnNames, 'final schema is id-only').toEqual(['id']);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
