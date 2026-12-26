import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeRef } from '@internal/migration-tools/refs';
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
  runRef,
  selfEmitMigration,
  setupJourney,
  sql,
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

const AUTHOR_MIGRATIONS = (migration: string, from: string, target: string) =>
  `Only if ${migration} was planned again under another name, or deleted on purpose: this database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author migrations that bring it back onto the graph: one from ${from} to its current contract, then one from there to ${target}. Commit them and deploy again.`;

const NOT_ON_A_BRANCH = (migration: string) =>
  `Only if ${migration} was planned again under another name, or deleted on purpose: db update moves the database to the target, and drops everything the target contract does not have, with its rows. Preview the changes`;

/** Adds a data change to a planned migration's `migration.ts` by hand, and runs that file. */
async function addDataChange(
  ctx: JourneyContext,
  dirName: string,
  statement: string,
): Promise<void> {
  const migrationTs = join(appMigrationsDir(ctx), dirName, 'migration.ts');
  const scaffold = readFileSync(migrationTs, 'utf-8').replace(
    /import \{ ([^}]*) \} from '([^']+\/migration)';/,
    "import { $1, rawSql } from '$2';",
  );
  expect(scaffold).toContain(', rawSql }');
  const end = scaffold.lastIndexOf('    ];');
  expect(end).toBeGreaterThan(0);
  const operation = `      rawSql({ id: 'data.own', label: 'Own data change', operationClass: 'data', target: { id: 'postgres' }, precheck: [], execute: [{ description: 'own', sql: ${JSON.stringify(statement)} }], postcheck: [] }),\n`;
  writeFileSync(migrationTs, `${scaffold.slice(0, end)}${operation}${scaffold.slice(end)}`);
  const emitted = await selfEmitMigration(ctx, ['--dir', join(appMigrationsDir(ctx), dirName)]);
  expect(emitted.exitCode, emitted.stderr).toBe(0);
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
            const missing = getLatestMigrationDir(ctx)!;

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
            expect(err.why).toContain(
              `The database applied ${missing}, which is not in this checkout.`,
            );
            expect(err.meta?.lastGraphHash).toBeUndefined();
            expect(remediation(err)).toMatch(
              /has been changed by migrations\. Unless .* author migrations/,
            );
            expect(remediation(err)).not.toMatch(/db update|ref set db/);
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
                { kind: 'user-choice', label: expect.stringContaining("Keep both sides' changes") },
                {
                  kind: 'run-command',
                  label: expect.stringContaining('copy your data changes into its migration.ts'),
                  command: `prisma-test migration plan --from ${deleted} --name <name>`,
                },
                { kind: 'user-choice', label: AUTHOR_MIGRATIONS(deleted, initialHash, targetHash) },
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
      'prints the git commands that find the branch first, and authored migrations last, for a database changed by migrations',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const { deleted, initialHash, targetHash } = await incidentDatabase(ctx);

            const drift = await runMigrate(ctx, []);

            expect(drift.exitCode).toBe(2);
            const actions = stripAnsi(`${drift.stdout}\n${drift.stderr}`)
              .split('\n')
              .filter((line) => line.startsWith('→ '));
            expect(actions).toHaveLength(5);
            expect(actions[0]).toBe('→ Fetch every branch: git fetch --all');
            expect(actions[1]).toMatch(
              new RegExp(
                `^→ Find the branch that has it .*: git log .* migrations/app/${deleted}$`,
              ),
            );
            expect(actions[4]).toBe(`→ ${AUTHOR_MIGRATIONS(deleted, initialHash, targetHash)}`);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'brings the incident database to the target with the db update the error previews when the ref permits it, run without --dry-run',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const { deleted, targetHash } = await incidentDatabase(ctx);
            await writeRef(join(appMigrationsDir(ctx), 'refs'), 'staging', {
              hash: targetHash,
              invariants: [],
              policies: { change: ['migrate', 'reconcile'] },
            });
            const refused = parseJsonOutput<MigrateErrorJson>(
              await runMigrate(ctx, ['--to', 'staging', '--json']),
            );
            expect(refused.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');

            const previewArgs = printedDbUpdateArgs(refused, NOT_ON_A_BRANCH(deleted));
            const preview = await runDbUpdate(ctx, [...previewArgs, '--json']);
            expect(preview.exitCode).toBe(0);
            expect(preview.stdout).toContain('User.name');

            const reconciled = await runDbUpdate(ctx, [
              ...previewArgs.filter((arg) => arg !== '--dry-run'),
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
      'keeps the rows of a branch deployed first when its migration is brought back and the printed plan is followed',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const deploy = ['--to', 'production', '--no-advance-ref'];
            const planTo = async (
              contract: Parameters<typeof swapContract>[1],
              args: readonly string[],
            ) => {
              swapContract(ctx, contract);
              expect((await runContractEmit(ctx)).exitCode).toBe(0);
              const plan = await planMigrationAndSelfEmit(ctx, args);
              expect(plan.exitCode, plan.stderr).toBe(0);
              const planned = getLatestMigrationDir(ctx)!;
              expect((await runRef(ctx, ['set', 'production', planned])).exitCode).toBe(0);
              return planned;
            };
            const initial = await planTo('contract-base', ['--name', 'initial']);
            expect((await runMigrate(ctx, deploy)).exitCode).toBe(0);

            const theirs = await planTo('contract-phone', ['--from', initial, '--name', 'a-phone']);
            expect((await runMigrate(ctx, deploy)).exitCode).toBe(0);
            await sql(
              connectionString,
              `insert into "user" (id, email, phone) values (1, 'ada@example.com', '555')`,
            );

            const theirDir = join(appMigrationsDir(ctx), theirs);
            const otherBranch = join(ctx.testDir, 'other-branch');
            renameSync(theirDir, otherBranch);
            await planTo('contract-bio', ['--from', initial, '--name', 'b-bio']);
            const refused = parseJsonOutput<MigrateErrorJson>(
              await runMigrate(ctx, [...deploy, '--json']),
            );
            expect(refused.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');
            expect(refused.meta?.missingMigrations).toEqual([theirs]);

            renameSync(otherBranch, theirDir);
            swapContract(ctx, 'contract-phone-bio');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            const unreachable = parseJsonOutput<MigrateErrorJson>(
              await runMigrate(ctx, [...deploy, '--json']),
            );
            expect(unreachable.code).toBe('MIGRATION.PATH_UNREACHABLE');
            expect(unreachable.why).toContain('each have migrations the other lacks');
            const printedPlan = unreachable.nextActions?.[1]?.command ?? '';
            expect(printedPlan).toMatch(/^prisma-test migration plan --from \S+ --name <name>$/);

            await planTo('contract-phone-bio', [
              ...printedPlan.replace('<name>', 'c-bio-again').split(' ').slice(3),
            ]);
            const deployed = await runMigrate(ctx, deploy);
            expect(deployed.exitCode, deployed.stderr).toBe(0);
            expect((await sql(connectionString, 'select * from "user"')).rows).toEqual([
              { id: 1, email: 'ada@example.com', phone: '555', bio: null },
            ]);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it.each([
      { ref: "the user's own migration", leaveRefAt: 'own' },
      { ref: "the other branch's contract", leaveRefAt: 'theirs' },
      { ref: 'the contract before both branches', leaveRefAt: 'common' },
    ] as const)(
      'keeps the other branch and runs the data change of the user when the printed steps are followed and the merge leaves the ref at $ref',
      async ({ leaveRefAt }) => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const setRef = async (to: string) =>
              expect((await runRef(ctx, ['set', 'production', to])).exitCode).toBe(0);
            const emit = async (contract: Parameters<typeof swapContract>[1]) => {
              swapContract(ctx, contract);
              expect((await runContractEmit(ctx)).exitCode).toBe(0);
            };
            const plan = async (args: readonly string[]) => {
              const planned = await planMigrationAndSelfEmit(ctx, args);
              expect(planned.exitCode, planned.stderr).toBe(0);
              return getLatestMigrationDir(ctx)!;
            };
            const deploy = ['--to', 'production', '--no-advance-ref'];

            await emit('contract-base');
            const initial = await plan(['--name', 'initial']);
            await setRef(initial);
            expect((await runMigrate(ctx, deploy)).exitCode).toBe(0);

            await emit('contract-phone');
            const theirs = await plan(['--from', initial, '--name', 'a-phone']);
            expect((await runMigrate(ctx, ['--no-advance-ref'])).exitCode).toBe(0);
            await sql(
              connectionString,
              `insert into "user" (id, email, phone) values (1, 'ada@example.com', '555')`,
            );
            const theirDir = join(appMigrationsDir(ctx), theirs);
            const otherBranch = join(ctx.testDir, 'other-branch');
            renameSync(theirDir, otherBranch);

            await emit('contract-bio');
            const own = await plan(['--from', initial, '--name', 'b-bio']);
            if (leaveRefAt !== 'common') await setRef(own);
            const refused = parseJsonOutput<MigrateErrorJson>(
              await runMigrate(ctx, [...deploy, '--json']),
            );
            expect(refused.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');

            renameSync(otherBranch, theirDir);
            if (leaveRefAt === 'theirs') await setRef(theirs);
            await emit('contract-phone-bio');

            const step = refused.nextActions?.find(({ command }) =>
              command?.includes(' migration plan '),
            );
            const again = await plan([
              ...(step?.command ?? '').replace('<name>', 'c-bio-again').split(' ').slice(3),
            ]);
            await addDataChange(ctx, again, `update "public"."user" set "bio" = 'new here'`);
            const [refSet] =
              /migration ref set production <new migration>/.exec(step?.label ?? '') ?? [];
            const refSetArgs = (refSet ?? '').replace('<new migration>', again).split(' ').slice(2);
            expect((await runRef(ctx, refSetArgs)).exitCode).toBe(0);

            const deployed = await runMigrate(ctx, deploy);
            expect(deployed.exitCode, deployed.stderr).toBe(0);
            expect((await sql(connectionString, 'select * from "user"')).rows).toEqual([
              { id: 1, email: 'ada@example.com', phone: '555', bio: 'new here' },
            ]);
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
