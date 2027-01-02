/**
 * The database-policy journeys of `db migrate --to <ref>` and `migration status --to <ref>`: a
 * ref whose policies differ is refused before any migration runs, applied with
 * `--permit-policy-change`, recorded by a policy-only run, and reported by `migration status`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { expect, it } from 'vitest';
import type { WithPolicyProject } from './database-policies-enforcement';
import {
  appRefsDir,
  appSignature,
  errorOf,
  insertDuplicateUsers,
  ledgerLength,
  MIGRATE_ONLY_DECLARED,
  MIGRATE_ONLY_RECORDED,
  type PolicyProject,
  planTo,
  recordedPolicies,
  schemaOf,
  writePolicyRef,
} from './database-policies-journey';
import {
  parseJsonOutput,
  runDbUpdate,
  runMigrate,
  runMigrationStatus,
} from './journey-test-helpers';

const CHANGE_DIFFERENCE = {
  setting: 'change',
  declared: ['migrate'],
  inForce: ['migrate', 'reconcile'],
};

export const DATA_LOSS_PERMITTED_RECORDED = {
  change: ['migrate', 'reconcile'],
  dataProtection: {
    dataLoss: 'data-loss-permitted',
    accessWidening: 'access-widening-with-consent',
  },
};

/** A database migrated to the base contract, whose signature records `dataLoss: data-loss-permitted`. */
export async function recordedDataLossPermitted(project: PolicyProject): Promise<string> {
  const base = await planTo(project, 'base', 'initial');
  const migrated = await runMigrate(project.ctx);
  expect(migrated.exitCode, `db migrate: ${migrated.stdout}\n${migrated.stderr}`).toBe(0);
  await writePolicyRef(project, 'production', base, {
    dataProtection: { dataLoss: 'data-loss-permitted' },
  });
  const recorded = await runMigrate(project.ctx, ['--to', 'production', '--permit-policy-change']);
  expect(recorded.exitCode, `policy-only run: ${recorded.stdout}\n${recorded.stderr}`).toBe(0);
  expect(await recordedPolicies(project)).toEqual(DATA_LOSS_PERMITTED_RECORDED);
  return base;
}

/** A database migrated to the base contract, a planned migration to the next, and ref `production` at the next declaring `change: [migrate]`. */
async function pendingRefWithPolicies(project: PolicyProject) {
  const base = await planTo(project, 'base', 'initial');
  const migrated = await runMigrate(project.ctx);
  expect(migrated.exitCode, `db migrate: ${migrated.stdout}\n${migrated.stderr}`).toBe(0);
  const next = await planTo(project, 'next', 'add-name');
  await writePolicyRef(project, 'production', next, MIGRATE_ONLY_DECLARED);
  return { base, next };
}

interface MigrateJson {
  readonly mode: 'plan' | 'apply';
  readonly migrations: readonly unknown[];
  readonly signature?: { readonly storageHash: string };
  readonly databasePoliciesUpdated?: readonly unknown[];
}

export function definePolicyMigrateJourneys(
  withProject: WithPolicyProject,
  timeout: number,
  /** Whether a run that stops keeps the migrations it finished recorded, as on every database that runs no migration in a transaction. */
  recordsEachMigration = false,
): void {
  it(
    'refuses a ref whose policies differ, before any migration runs',
    async (test) => {
      await withProject(test, async (project) => {
        const { base } = await pendingRefWithPolicies(project);
        const ledgerBefore = await ledgerLength(project);
        const schemaBefore = await schemaOf(project);

        const refused = await runMigrate(project.ctx, ['--to', 'production', '--json']);

        expect(errorOf(refused)).toEqual({
          code: 'MIGRATION.POLICY_MISMATCH',
          severity: 'error',
          docsUrl:
            'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.POLICY_MISMATCH',
          summary: "The ref's policies differ from the database's",
          why: 'production declares change: migrate; the database has change: migrate, reconcile.',
          nextActions: [
            {
              kind: 'user-choice',
              label:
                "Nothing runs while production declares policies that differ from the database's. Report the difference to whoever owns the database.",
            },
          ],
          meta: { spaceId: 'app', ref: { name: 'production' }, differences: [CHANGE_DIFFERENCE] },
        });
        expect({
          storageHash: (await appSignature(project))?.storageHash,
          policies: await recordedPolicies(project),
          ledger: await ledgerLength(project),
        }).toEqual({ storageHash: base, policies: undefined, ledger: ledgerBefore });
        expect(await schemaOf(project)).toEqual(schemaBefore);
      });
    },
    timeout,
  );

  it(
    'records the policies with db update --to <ref> on a database at its contract, and writes no ledger entry',
    async (test) => {
      await withProject(test, async (project) => {
        const base = await planTo(project, 'base', 'initial');
        const migrated = await runMigrate(project.ctx);
        expect(migrated.exitCode, `db migrate: ${migrated.stdout}\n${migrated.stderr}`).toBe(0);
        await writePolicyRef(project, 'production', base, {
          dataProtection: { dataLoss: 'data-loss-permitted' },
        });
        const ledgerBefore = await ledgerLength(project);

        const updated = await runDbUpdate(project.ctx, [
          '--to',
          'production',
          '--permit-policy-change',
          '--json',
        ]);

        expect(updated.exitCode, `db update: ${updated.stdout}\n${updated.stderr}`).toBe(0);
        expect(parseJsonOutput(updated)).toMatchObject({
          databasePoliciesUpdated: [
            {
              setting: 'dataProtection.dataLoss',
              declared: 'data-loss-permitted',
              inForce: 'data-loss-with-consent',
            },
          ],
        });
        expect({
          policies: await recordedPolicies(project),
          ledger: await ledgerLength(project),
        }).toEqual({ policies: DATA_LOSS_PERMITTED_RECORDED, ledger: ledgerBefore });
      });
    },
    timeout,
  );

  it(
    'leaves the recorded policies as they were when the run fails on its second migration',
    async (test) => {
      await withProject(test, async (project) => {
        const base = await recordedDataLossPermitted(project);
        await insertDuplicateUsers(project);
        const next = await planTo(project, 'next', 'add-name');
        const unique = await planTo(project, 'unique', 'unique-email');
        await writePolicyRef(project, 'production', unique, MIGRATE_ONLY_DECLARED);
        const ledgerBefore = await ledgerLength(project);

        const failed = await runMigrate(project.ctx, [
          '--to',
          'production',
          '--permit-policy-change',
          '--json',
        ]);

        const failure = errorOf(failed);
        expect(failure).toMatchObject({
          code: 'MIGRATION.EXECUTION_FAILED',
          meta: { failingSpace: 'app' },
        });
        expect(await ledgerLength(project)).toBe(ledgerBefore + (recordsEachMigration ? 1 : 0));
        expect({
          storageHash: (await appSignature(project))?.storageHash,
          policies: await recordedPolicies(project),
        }).toEqual({
          storageHash: recordsEachMigration ? next : base,
          policies: DATA_LOSS_PERMITTED_RECORDED,
        });
      });
    },
    timeout,
  );

  it(
    'with --permit-policy-change, applies the migrations and records the policies',
    async (test) => {
      await withProject(test, async (project) => {
        const { next } = await pendingRefWithPolicies(project);

        const applied = await runMigrate(project.ctx, [
          '--to',
          'production',
          '--permit-policy-change',
          '--json',
        ]);

        expect(applied.exitCode, `db migrate: ${applied.stdout}\n${applied.stderr}`).toBe(0);
        const document = parseJsonOutput<MigrateJson>(applied);
        expect({ ...document, migrations: document.migrations.length }).toMatchObject({
          mode: 'apply',
          migrations: 1,
          signature: { storageHash: next },
          databasePoliciesUpdated: [CHANGE_DIFFERENCE],
        });
        expect({
          storageHash: (await appSignature(project))?.storageHash,
          policies: await recordedPolicies(project),
        }).toEqual({ storageHash: next, policies: MIGRATE_ONLY_RECORDED });
      });
    },
    timeout,
  );

  it(
    'records the policies with no migration to run, and writes no ledger entry',
    async (test) => {
      await withProject(test, async (project) => {
        const base = await planTo(project, 'base', 'initial');
        const migrated = await runMigrate(project.ctx);
        expect(migrated.exitCode, `db migrate: ${migrated.stdout}\n${migrated.stderr}`).toBe(0);
        await writePolicyRef(project, 'production', base, MIGRATE_ONLY_DECLARED);
        const ledgerBefore = await ledgerLength(project);

        const recorded = await runMigrate(project.ctx, [
          '--to',
          'production',
          '--permit-policy-change',
          '--json',
        ]);

        expect(recorded.exitCode, `db migrate: ${recorded.stdout}\n${recorded.stderr}`).toBe(0);
        expect(parseJsonOutput<MigrateJson>(recorded)).toMatchObject({
          mode: 'apply',
          migrations: [],
          databasePoliciesUpdated: [CHANGE_DIFFERENCE],
        });
        expect({
          policies: await recordedPolicies(project),
          ledger: await ledgerLength(project),
        }).toEqual({ policies: MIGRATE_ONLY_RECORDED, ledger: ledgerBefore });
      });
    },
    timeout,
  );

  it.for<{ readonly flags: readonly string[]; readonly given: string }>([
    { flags: [], given: 'without --permit-policy-change' },
    { flags: ['--permit-policy-change'], given: 'with --permit-policy-change' },
  ])(
    'applies a ref without policies to a database with none, $given, and records none',
    { timeout },
    async ({ flags }, test) => {
      await withProject(test, async (project) => {
        await planTo(project, 'base', 'initial');
        const migrated = await runMigrate(project.ctx);
        expect(migrated.exitCode, `db migrate: ${migrated.stdout}\n${migrated.stderr}`).toBe(0);
        const next = await planTo(project, 'next', 'add-name');
        await writeRef(appRefsDir(project), 'production', { hash: next, invariants: [] });

        const applied = await runMigrate(project.ctx, ['--to', 'production', ...flags, '--json']);

        expect(applied.exitCode, `db migrate: ${applied.stdout}\n${applied.stderr}`).toBe(0);
        const document = parseJsonOutput<MigrateJson>(applied);
        expect({
          migrations: document.migrations.length,
          storageHash: document.signature?.storageHash,
          databasePoliciesUpdated: document.databasePoliciesUpdated,
        }).toStrictEqual({
          migrations: 1,
          storageHash: next,
          databasePoliciesUpdated: undefined,
        });
        expect({
          storageHash: (await appSignature(project))?.storageHash,
          policies: await recordedPolicies(project),
        }).toStrictEqual({ storageHash: next, policies: undefined });
      });
    },
  );

  it(
    'refuses a ref file whose policies are invalid as an invalid ref file, naming the file and the field',
    async (test) => {
      await withProject(test, async (project) => {
        const base = await planTo(project, 'base', 'initial');
        const refPath = join(appRefsDir(project), 'production.json');
        mkdirSync(appRefsDir(project), { recursive: true });
        writeFileSync(
          refPath,
          JSON.stringify({
            formatVersion: 1,
            hash: base,
            invariants: [],
            policies: { change: ['migrat'] },
          }),
        );

        const refused = await runMigrate(project.ctx, [
          '--to',
          'production',
          '--permit-policy-change',
          '--json',
        ]);

        expect(errorOf(refused)).toMatchObject({
          code: 'MIGRATION.INVALID_REF_FILE',
          why: expect.stringContaining('policies.change[0] must be "migrate" or "reconcile"'),
          meta: { path: expect.stringMatching(/migrations\/app\/refs\/production\.json$/) },
        });
      });
    },
    timeout,
  );

  it(
    'migration status --to <ref> lists the policy settings that differ',
    async (test) => {
      await withProject(test, async (project) => {
        await pendingRefWithPolicies(project);

        const human = await runMigrationStatus(project.ctx, ['--to', 'production']);
        const json = await runMigrationStatus(project.ctx, ['--to', 'production', '--json']);

        expect(human.exitCode).toBe(0);
        const output = stripAnsi(`${human.stdout}\n${human.stderr}`);
        expect(output).toContain('differences:');
        expect(output).toContain('change: ref declares migrate, database has migrate, reconcile');
        expect(output).toContain('; policies differ from production');
        expect(parseJsonOutput(json)).toMatchObject({
          policyDifferences: [CHANGE_DIFFERENCE],
        });
      });
    },
    timeout,
  );
}
