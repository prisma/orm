import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  getLatestMigrationDir,
  type JourneyContext,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runMigrate,
  runOnEngine,
  setupJourney,
  swapContract,
} from './utils/journey-test-helpers';

/** The typed remediation as one blob, so a regex can look for a named command. */
function remediation(error: MigrateErrorJson): string {
  return (error.nextActions ?? [])
    .map((action) => `${action.label} ${action.command ?? ''}`)
    .join('\n');
}

/** The arguments a next action's command gives `command`, as a shell would pass them. */
function printedArgs(error: MigrateErrorJson, label: string, command: string): string[] {
  const printed = error.nextActions?.find((action) => action.label === label)?.command ?? '';
  const start = printed.indexOf(command);
  expect(start, `"${label}" names \`${command}\`: ${printed}`).toBeGreaterThanOrEqual(0);
  return printed
    .slice(start + command.length)
    .split(/\s+/)
    .filter((arg) => arg !== '')
    .map((arg) => arg.replace(/^'(.*)'$/, '$1'));
}

/** The error advises no `migration plan`, says why, and each command it prints runs. */
async function expectOnlyRunnableCommands(
  ctx: JourneyContext,
  error: MigrateErrorJson,
  reason: string,
) {
  expect(
    (error.nextActions ?? []).some(
      (action) => action.command === undefined && action.label.includes(reason),
    ),
    JSON.stringify(error.nextActions),
  ).toBe(true);
  const commands = (error.nextActions ?? []).flatMap((action) =>
    action.command === undefined ? [] : [action.command.split(/\s+/).slice(1)],
  );
  expect(commands.map((words) => words.slice(0, 2).join(' '))).toEqual(['migration list']);
  for (const words of commands) {
    const run = await runOnEngine(ctx, words);
    expect(run.exitCode, run.stderr).toBe(0);
  }
}

interface MigrateErrorJson {
  readonly ok?: boolean;
  readonly code?: string;
  readonly meta?: {
    readonly signature?: { readonly storageHash: string };
    readonly lastGraphHash?: string;
    readonly missingMigrations?: readonly string[];
    readonly fromHash?: string;
    readonly targetHash?: string;
    readonly kind?: string;
  };
  readonly nextActions?: readonly { readonly label: string; readonly command?: string }[];
  readonly why?: string;
}

function appMigrationsDir(ctx: JourneyContext): string {
  return join(ctx.testDir, 'migrations', 'app');
}

function migrationTo(ctx: JourneyContext, dirName: string): string {
  const manifest = JSON.parse(
    readFileSync(join(appMigrationsDir(ctx), dirName, 'migration.json'), 'utf-8'),
  ) as { to: string };
  return manifest.to;
}

function removeAppMigrationBundles(ctx: JourneyContext): void {
  const dir = appMigrationsDir(ctx);
  for (const name of readdirSync(dir)) {
    if (name === 'refs' || name.startsWith('.')) continue;
    rmSync(join(dir, name), { recursive: true, force: true });
  }
}

interface Incident {
  readonly initialHash: string;
  readonly deleted: string;
  readonly signatureHash: string;
  readonly targetHash: string;
}

/**
 * A database that applied a migration which was then deleted, in a project whose graph has since
 * moved on to a new target from the migration before it.
 */
async function incidentDatabase(ctx: JourneyContext): Promise<Incident> {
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

  rmSync(join(appMigrationsDir(ctx), deleted), { recursive: true, force: true });
  swapContract(ctx, 'contract-phone');
  expect((await runContractEmit(ctx)).exitCode).toBe(0);
  expect((await planMigrationAndSelfEmit(ctx, ['--name', 'add-phone'])).exitCode).toBe(0);
  const targetHash = migrationTo(ctx, getLatestMigrationDir(ctx)!);
  return { initialHash, deleted, signatureHash, targetHash };
}

/** The `db update` arguments of a printed next action, after `<bin> db update`. */
function printedDbUpdateArgs(error: MigrateErrorJson, label: string): readonly string[] {
  const command = error.nextActions?.find((action) => action.label === label)?.command;
  const words = command?.split(' ') ?? [];
  expect(words.slice(1, 3)).toEqual(['db', 'update']);
  return words.slice(3);
}

async function withJourney(
  createTempDir: () => string,
  connectionString: string,
  fn: (ctx: JourneyContext) => Promise<void>,
): Promise<void> {
  const ctx = setupJourney({ connectionString, createTempDir });
  await fn(ctx);
}

withTempDir(({ createTempDir }) => {
  describe('migrate pre-DDL drift check (e2e)', () => {
    it(
      'refuses cold-clone drift when the live signature is not in the on-disk graph',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            const firstApply = await runMigrate(ctx, ['--no-advance-ref', '--json']);
            expect(firstApply.exitCode).toBe(0);
            const firstJson = parseJsonOutput<{ signature: { storageHash: string } }>(firstApply);
            const staleSignature = firstJson.signature.storageHash;

            removeAppMigrationBundles(ctx);
            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'replacement'])).exitCode).toBe(
              0,
            );

            const drift = await runMigrate(ctx, ['--json']);
            expect(drift.exitCode).not.toBe(0);
            const err = parseJsonOutput<MigrateErrorJson>(drift);
            expect(err.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');
            expect(err.meta).toMatchObject({
              signature: { storageHash: staleSignature },
              missingMigrations: [],
            });
            expect(err.meta?.lastGraphHash).toBeUndefined();
            expect(remediation(err)).toMatch(/db update/);
            expect(remediation(err)).not.toMatch(/ref set db/);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'explains a signature left by a deleted migration from the ledger, without a reset',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const { initialHash, deleted, signatureHash, targetHash } = await incidentDatabase(ctx);

            const drift = await runMigrate(ctx, ['--json']);

            expect(drift.exitCode).toBe(2);
            expect(parseJsonOutput(drift)).toEqual({
              code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
              severity: 'error',
              docsUrl:
                'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.SIGNATURE_NOT_IN_GRAPH',
              summary: 'The database is at a contract that is not in the migration graph',
              why: `The database's contract signature names ${signatureHash}, which no migration in migrations/app starts or ends at. After ${initialHash}, the last graph contract it reached, it applied ${deleted}, which is no longer on disk.`,
              nextActions: [
                {
                  kind: 'run-command',
                  label:
                    'db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes',
                  command: `prisma-test db update --to ${targetHash} --dry-run`,
                },
                {
                  kind: 'run-command',
                  label: 'Reconcile the database',
                  command: `prisma-test db update --to ${targetHash}`,
                },
              ],
              meta: {
                spaceId: 'app',
                signature: { storageHash: signatureHash },
                targetHash,
                change: ['migrate', 'reconcile'],
                lastGraphHash: initialHash,
                missingMigrations: [deleted],
              },
            });
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'prints that db update moves the database without a reset, and asks before losing data unless the database permits it',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const { targetHash } = await incidentDatabase(ctx);

            const drift = await runMigrate(ctx, []);

            expect(drift.exitCode).toBe(2);
            expect(stripAnsi(`${drift.stdout}\n${drift.stderr}`).split('\n')).toContain(
              `→ db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes: prisma-test db update --to ${targetHash} --dry-run`,
            );
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'brings the incident database to the target with the db update the error prints',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const { targetHash } = await incidentDatabase(ctx);
            const refused = parseJsonOutput<MigrateErrorJson>(await runMigrate(ctx, ['--json']));
            expect(refused.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');

            const preview = await runDbUpdate(ctx, [
              ...printedDbUpdateArgs(
                refused,
                'db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes',
              ),
              '--json',
            ]);
            expect(preview.exitCode).toBe(0);
            expect(preview.stdout).toContain('User.name');

            const reconciled = await runDbUpdate(ctx, [
              ...printedDbUpdateArgs(refused, 'Reconcile the database'),
              '--delete',
              'User.name',
            ]);
            expect(reconciled.exitCode).toBe(0);

            const migrated = await runMigrate(ctx, ['--json']);
            expect(migrated.exitCode).toBe(0);
            expect(
              parseJsonOutput<{ signature: { storageHash: string } }>(migrated).signature
                .storageHash,
            ).toBe(targetHash);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'proceeds on re-run when the signature already matches a graph node',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            expect((await runMigrate(ctx, ['--json'])).exitCode).toBe(0);
            const second = await runMigrate(ctx, ['--json']);
            expect(second.exitCode).toBe(0);
            expect(parseJsonOutput(second)).toMatchObject({ mode: 'apply', migrations: [] });
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'proceeds on greenfield when no app signature is present',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            const apply = await runMigrate(ctx, ['--json']);
            expect(apply.exitCode).toBe(0);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'refuses when a signature is present but the on-disk graph is empty',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbInit(ctx)).exitCode).toBe(0);

            const drift = await runMigrate(ctx, ['--json']);
            expect(drift.exitCode).not.toBe(0);
            const err = parseJsonOutput<MigrateErrorJson>(drift);
            expect(err.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');
            expect(err.meta?.signature?.storageHash).toMatch(/^[a-f0-9]{64}$/);
            expect(err.meta?.missingMigrations).toEqual([]);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'runs the drift check before --to resolution when the signature drifted',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            expect((await runMigrate(ctx, ['--no-advance-ref'])).exitCode).toBe(0);

            removeAppMigrationBundles(ctx);
            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            const replacementPlan = await planMigrationAndSelfEmit(ctx, ['--name', 'replacement']);
            expect(replacementPlan.exitCode).toBe(0);
            const bundleDir = readdirSync(appMigrationsDir(ctx))
              .filter((d) => d !== 'refs' && !d.startsWith('.'))
              .sort()
              .at(-1)!;

            const drift = await runMigrate(ctx, ['--to', bundleDir, '--json']);
            expect(drift.exitCode).not.toBe(0);
            const err = parseJsonOutput<MigrateErrorJson>(drift);
            expect(err.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'surfaces PATH_UNREACHABLE with actionable fix when the graph walk cannot reach the target',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            expect((await runMigrate(ctx, ['--advance-ref', 'db'])).exitCode).toBe(0);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'add-name'])).exitCode).toBe(0);

            swapContract(ctx, 'contract-v3');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const unreachable = await runMigrate(ctx, ['--json']);
            expect(unreachable.exitCode).not.toBe(0);
            const err = parseJsonOutput<MigrateErrorJson>(unreachable);
            expect(err.code).toBe('MIGRATION.PATH_UNREACHABLE');
            expect(err.meta?.kind).toBe('pathUnreachable');
            expect(remediation(err)).toMatch(/migration list/);
            expect(remediation(err)).toMatch(/migration plan/);
            expect(remediation(err)).toMatch(/migration show/);

            const plan = await planMigrationAndSelfEmit(
              ctx,
              printedArgs(err, 'Plan the missing edge', 'migration plan'),
            );
            expect(plan.exitCode, plan.stderr).toBe(0);
            const apply = await runMigrate(ctx, printedArgs(err, 'Apply it', 'db migrate'));
            expect(apply.exitCode, apply.stderr).toBe(0);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'prints commands that run on an empty database when no db ref names a plan origin',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const err = parseJsonOutput<MigrateErrorJson>(await runMigrate(ctx, ['--json']));
            expect(err.code).toBe('MIGRATION.PATH_UNREACHABLE');

            const plan = await planMigrationAndSelfEmit(
              ctx,
              printedArgs(err, 'Plan the missing edge', 'migration plan'),
            );
            expect(plan.exitCode, plan.stderr).toBe(0);
            const apply = await runMigrate(ctx, printedArgs(err, 'Apply it', 'db migrate'));
            expect(apply.exitCode, apply.stderr).toBe(0);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'prints no migration plan for a --dry-run from a contract no migration records',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            const initialHash = migrationTo(ctx, getLatestMigrationDir(ctx)!);
            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const dryRun = ['--dry-run', '--from', '@contract', '--to', initialHash, '--json'];
            const err = parseJsonOutput<MigrateErrorJson>(await runMigrate(ctx, dryRun));
            expect(err.code).toBe('MIGRATION.PATH_UNREACHABLE');
            await expectOnlyRunnableCommands(
              ctx,
              err,
              '`migration plan` starts only from a contract a migration records',
            );
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'prints no migration plan for a db migrate --to @empty that no migration reaches',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            expect((await runMigrate(ctx)).exitCode).toBe(0);

            const err = parseJsonOutput<MigrateErrorJson>(
              await runMigrate(ctx, ['--to', '@empty', '--json']),
            );
            expect(err.code).toBe('MIGRATION.PATH_UNREACHABLE');
            await expectOnlyRunnableCommands(
              ctx,
              err,
              '`migration plan` does not plan a migration to the empty contract',
            );
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'prints commands that run when the unreachable target is a contract a migration names',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
            const initialHash = migrationTo(ctx, getLatestMigrationDir(ctx)!);
            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            const addNamePlan = ['--from', initialHash, '--name', 'add-name'];
            expect((await planMigrationAndSelfEmit(ctx, addNamePlan)).exitCode).toBe(0);
            const addName = getLatestMigrationDir(ctx)!;
            expect((await runMigrate(ctx)).exitCode).toBe(0);

            const unreachable = await runMigrate(ctx, ['--to', `${addName}^`, '--json']);
            const err = parseJsonOutput<MigrateErrorJson>(unreachable);
            expect(err.code).toBe('MIGRATION.PATH_UNREACHABLE');
            expect(err.meta?.targetHash).toBe(initialHash);

            const planArgs = printedArgs(err, 'Plan the missing edge', 'migration plan');
            expect(planArgs).toContain('--to');
            const dropNameColumn = ['--delete', 'User.name'];
            const plan = await planMigrationAndSelfEmit(ctx, [...planArgs, ...dropNameColumn]);
            expect(plan.exitCode, plan.stderr).toBe(0);
            const apply = await runMigrate(ctx, printedArgs(err, 'Apply it', 'db migrate'));
            expect(apply.exitCode, apply.stderr).toBe(0);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
