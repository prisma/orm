import { copyFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  engineError,
  getMigrationDirs,
  type JourneyContext,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
  setupJourney,
  swapContract,
} from './utils/journey-test-helpers';

const JOURNEY_FIXTURES_DIR = join(
  import.meta.dirname,
  'fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys',
);

interface MigrationManifest {
  readonly from: string | null;
  readonly to: string;
}

interface PlanJsonResult {
  readonly ok?: boolean;
  readonly from: string | null;
  readonly to: string;
  readonly dir?: string;
  readonly baselineDir?: string;
  readonly noOp?: boolean;
}

function appMigrationsDir(ctx: JourneyContext): string {
  return join(ctx.testDir, 'migrations', 'app');
}

function refsDir(ctx: JourneyContext): string {
  return join(appMigrationsDir(ctx), 'refs');
}

function readManifest(ctx: JourneyContext, dirName: string): MigrationManifest {
  const raw = readFileSync(join(appMigrationsDir(ctx), dirName, 'migration.json'), 'utf-8');
  return JSON.parse(raw) as MigrationManifest;
}

function readDbRefHash(ctx: JourneyContext): string {
  const raw = readFileSync(join(refsDir(ctx), 'db.json'), 'utf-8');
  return (JSON.parse(raw) as { hash: string }).hash;
}

function dbRefSnapshotExists(ctx: JourneyContext): boolean {
  const storeDir = contractSnapshotDir(join(ctx.testDir, 'migrations'), readDbRefHash(ctx));
  return (
    existsSync(join(storeDir, 'contract.json')) &&
    existsSync(join(storeDir, 'contract.d.ts')) &&
    statSync(join(storeDir, 'contract.json')).size > 0
  );
}

function listAppMigrationBundleDirs(ctx: JourneyContext): string[] {
  return getMigrationDirs(ctx).filter((d) => d !== 'refs');
}

async function emitAllAppMigrations(ctx: JourneyContext): Promise<void> {
  for (const dir of listAppMigrationBundleDirs(ctx)) {
    const result = await selfEmitMigration(ctx, ['--dir', `migrations/app/${dir}`]);
    expect(result.exitCode, `emit ${dir}`).toBe(0);
  }
}

async function runAutoBaselinePlanAndEmit(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
): Promise<ReturnType<typeof runMigrationPlan>> {
  const planResult = await runMigrationPlan(ctx, extraArgs);
  if (planResult.exitCode !== 0) {
    return planResult;
  }
  await emitAllAppMigrations(ctx);
  return planResult;
}

async function seedDevToShipTrap(ctx: JourneyContext): Promise<{ dbRefHash: string }> {
  expect((await runContractEmit(ctx)).exitCode).toBe(0);
  expect((await runDbInit(ctx)).exitCode).toBe(0);

  swapContract(ctx, 'contract-additive');
  expect((await runContractEmit(ctx)).exitCode).toBe(0);
  expect((await runDbUpdate(ctx)).exitCode).toBe(0);

  swapContract(ctx, 'contract-phone');
  expect((await runContractEmit(ctx)).exitCode).toBe(0);

  return { dbRefHash: readDbRefHash(ctx) };
}

function setupExtensionJourney(
  connectionString: string,
  createTempDir: () => string,
): JourneyContext {
  const ctx = setupJourney({ connectionString, createTempDir });
  copyFileSync(join(JOURNEY_FIXTURES_DIR, 'contract-base.ts'), join(ctx.testDir, 'contract.ts'));
  writeFileSync(
    ctx.configPath,
    `import postgresAdapter from '@internal/adapter-postgres/control';
import { definePrismaConfig } from '@prisma/cli-engine';
import postgresDriver from '@internal/driver-postgres/control';
import pgvector from '@internal/extension-pgvector/control';
import sql from '@internal/family-sql/control';
import postgres from '@internal/target-postgres/control';
import { contract } from './contract';

export default definePrismaConfig({
  orm: {
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [pgvector],
  contract: {
    source: {
      format: 'typescript',
      load: async () => ({ ok: true as const, value: contract }),
    },
    output: 'output/contract.json',
    types: 'output/contract.d.ts',
    typesModule: '@internal/postgres/contract-types',
  },
  db: {
    connection: ${JSON.stringify(connectionString)},
  },
  migrations: {
    dir: 'migrations',
    module: '@internal/postgres/migration',
  },
},
});
`,
    'utf-8',
  );
  return ctx;
}

// Simulates a store entry that has gone missing (e.g. `migrations/snapshots/`
// was not restored from version control) while the db ref's pointer still
// exists and still names that hash.
function stripDbSnapshot(ctx: JourneyContext): void {
  const storeDir = contractSnapshotDir(join(ctx.testDir, 'migrations'), readDbRefHash(ctx));
  rmSync(storeDir, { recursive: true, force: true });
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
  describe('migration plan ref-aware resolution (e2e)', () => {
    it(
      'J4 reproduction: auto-baseline pair applies via migrate',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            const { dbRefHash } = await seedDevToShipTrap(ctx);

            const plan = await runMigrationPlan(ctx, [
              '--name',
              'add-phone',
              '--delete',
              'User.name',
              '--json',
            ]);
            expect(plan.exitCode).toBe(0);
            const planJson = parseJsonOutput<PlanJsonResult>(plan);
            expect(planJson.baselineDir).toBeDefined();
            expect(planJson.dir).toBeDefined();
            expect(planJson.baselineDir! < planJson.dir!).toBe(true);

            const dirs = listAppMigrationBundleDirs(ctx);
            expect(dirs).toHaveLength(2);
            expect(dirs[0]! < dirs[1]!).toBe(true);

            const baselineMeta = readManifest(ctx, dirs[0]!);
            const deltaMeta = readManifest(ctx, dirs[1]!);
            expect(baselineMeta.from).toBeNull();
            expect(baselineMeta.to).toBe(dbRefHash);
            expect(deltaMeta.from).toBe(dbRefHash);
            expect(deltaMeta.to).toBe(planJson.to);

            await emitAllAppMigrations(ctx);
            const apply = await runMigrate(ctx, ['--advance-ref', 'db', '--json']);
            expect(apply.exitCode).toBe(0);
            const applyJson = parseJsonOutput<{
              ok: boolean;
              migrationsApplied: number;
              signatureHash: string;
              advancedRef: { name: string; hash: string } | null;
            }>(apply);
            expect(applyJson.ok).toBe(true);
            expect(applyJson.migrationsApplied).toBeGreaterThanOrEqual(1);
            expect(applyJson.signatureHash).toBe(planJson.to);
            expect(applyJson.advancedRef).toEqual({
              name: 'db',
              hash: planJson.to,
            });
            expect(readDbRefHash(ctx)).toBe(planJson.to);
            expect(dbRefSnapshotExists(ctx)).toBe(true);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'implicit db resolution produces single delta when graph is non-empty',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            await seedDevToShipTrap(ctx);
            expect(
              (
                await runAutoBaselinePlanAndEmit(ctx, [
                  '--name',
                  'trap-close',
                  '--delete',
                  'User.name',
                  '--json',
                ])
              ).exitCode,
            ).toBe(0);
            const applied = await runMigrate(ctx, ['--json']);
            expect(applied.exitCode).toBe(0);
            const appliedHash = parseJsonOutput<{ signatureHash: string }>(applied).signatureHash;

            swapContract(ctx, 'contract-phone-bio');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const plan = await runMigrationPlan(ctx, ['--json']);
            expect(plan.exitCode).toBe(0);
            const planJson = parseJsonOutput<PlanJsonResult>(plan);
            expect(planJson.baselineDir).toBeUndefined();
            expect(listAppMigrationBundleDirs(ctx)).toHaveLength(3);
            expect(readDbRefHash(ctx)).toBe(appliedHash);
            expect(planJson.from).toBe(appliedHash);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'explicit --from staging ref resolves through the snapshot store',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbInit(ctx, ['--advance-ref', 'staging'])).exitCode).toBe(0);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect(
              (
                await runAutoBaselinePlanAndEmit(ctx, [
                  '--from',
                  'staging',
                  '--name',
                  'init',
                  '--json',
                ])
              ).exitCode,
            ).toBe(0);
            expect((await runMigrate(ctx)).exitCode).toBe(0);

            swapContract(ctx, 'contract-phone');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const stagingHash = JSON.parse(
              readFileSync(join(refsDir(ctx), 'staging.json'), 'utf-8'),
            ).hash;
            const plan = await runMigrationPlan(ctx, [
              '--from',
              'staging',
              '--name',
              'from-staging',
              '--json',
            ]);
            expect(plan.exitCode).toBe(0);
            const planJson = parseJsonOutput<PlanJsonResult>(plan);
            expect(planJson.from).toBe(stagingHash);
            expect(planJson.baselineDir).toBeUndefined();
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'explicit --from graph-node hash uses bundle contract source',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            const plan0 = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
            expect(plan0.exitCode).toBe(0);
            const c1Hash = parseJsonOutput<{ to: string }>(plan0).to;
            expect((await runMigrate(ctx)).exitCode).toBe(0);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            const plan = await runMigrationPlan(ctx, [
              '--from',
              c1Hash,
              '--name',
              'from-hash',
              '--json',
            ]);
            expect(plan.exitCode).toBe(0);
            const planJson = parseJsonOutput<PlanJsonResult>(plan);
            expect(planJson.from).toBe(c1Hash);
            expect(planJson.baselineDir).toBeUndefined();
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    /** The refusal `migration plan` gives with the db ref off the graph, and the commands it prints. */
    /** The refusal of `migration plan` with `args`, whose origin is the ref `refName` off the graph at `refHash`. */
    async function refusedPlan(
      ctx: JourneyContext,
      refHash: string,
      args: readonly string[] = [],
      refName = 'db',
    ) {
      const plan = await runMigrationPlan(ctx, [...args, '--json']);
      expect(plan.exitCode).toBe(2);
      const terminal = plan.json.at(-1);
      const envelope =
        terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;
      expect(envelope).toMatchObject({
        ok: false,
        error: {
          code: 'MIGRATION.HASH_NOT_IN_GRAPH',
          summary: `The \`${refName}\` ref points at contract \`${refHash}\`, which is not present in your migration graph`,
        },
      });
      const failed = envelope !== undefined && !envelope.ok ? envelope : undefined;
      const nextActions = failed?.nextActions ?? [];
      return {
        labels: nextActions.map((action) => action.label),
        commands: nextActions.map((action) => action.command ?? ''),
      };
    }

    const argsOf = (command: string, verb: string) =>
      command
        .slice(command.indexOf(verb) + verb.length)
        .split(' ')
        .filter(Boolean);

    it(
      'refuses when db update moved the db ref off the migration graph to the emitted contract, and its plan gets it back',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect(
              (await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json'])).exitCode,
            ).toBe(0);
            expect((await runMigrate(ctx)).exitCode).toBe(0);
            const [initDir] = listAppMigrationBundleDirs(ctx);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbUpdate(ctx)).exitCode).toBe(0);
            const dbHash = readDbRefHash(ctx);

            const refused = await refusedPlan(ctx, dbHash);
            expect(refused.commands).toHaveLength(1);
            const [command = ''] = refused.commands;
            expect(command).toMatch(new RegExp(`migration plan --from ${initDir}$`));
            expect(refused.labels).toEqual(['Plan a migration to the emitted contract']);

            const catchUp = await planMigrationAndSelfEmit(ctx, [
              ...argsOf(command, 'migration plan '),
              '--name',
              'catch-up',
              '--json',
            ]);
            expect(catchUp.exitCode, JSON.stringify(engineError(catchUp))).toBe(0);
            expect(parseJsonOutput<PlanJsonResult>(catchUp).to).toBe(dbHash);

            const next = await runMigrationPlan(ctx, ['--json']);
            expect(next.exitCode, JSON.stringify(engineError(next))).toBe(0);
            expect(parseJsonOutput<PlanJsonResult>(next)).toMatchObject({ noOp: true });
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'refuses when the contract changed after db update moved the db ref off the migration graph, and plans to the emitted contract, then db update',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect(
              (await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json'])).exitCode,
            ).toBe(0);
            expect((await runMigrate(ctx)).exitCode).toBe(0);
            const [initDir] = listAppMigrationBundleDirs(ctx);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbUpdate(ctx)).exitCode).toBe(0);
            const intermediate = readDbRefHash(ctx);

            swapContract(ctx, 'contract-phone');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const refused = await refusedPlan(ctx, intermediate, ['--name', 'phone']);
            expect(refused.commands).toHaveLength(2);
            const [plan = '', update = ''] = refused.commands;
            expect(plan).toMatch(new RegExp(`migration plan --from ${initDir} --name=phone$`));
            expect(update).toMatch(/db update --advance-ref db$/);
            expect(refused.labels).toEqual([
              'Plan a migration to the emitted contract',
              'Then bring the development database and the db ref to the emitted contract',
            ]);

            const planned = await planMigrationAndSelfEmit(ctx, [
              ...argsOf(plan, 'migration plan '),
              '--json',
            ]);
            expect(planned.exitCode, JSON.stringify(engineError(planned))).toBe(0);
            const plannedResult = planned.json.at(-1);
            expect(
              plannedResult !== undefined && plannedResult.kind === 'result'
                ? plannedResult.envelope.nextActions?.at(-1)?.command
                : plannedResult,
            ).toBe(update);
            const emitted = parseJsonOutput<PlanJsonResult>(planned).to;
            expect(emitted).not.toBe(intermediate);
            expect(
              listAppMigrationBundleDirs(ctx).map((dir) => readManifest(ctx, dir).to),
            ).not.toContain(intermediate);

            const updated = await runDbUpdate(ctx, [
              ...argsOf(update, 'db update'),
              '--delete',
              'User.name',
            ]);
            expect(updated.exitCode, JSON.stringify(engineError(updated))).toBe(0);
            expect(readDbRefHash(ctx)).toBe(emitted);

            const next = await runMigrationPlan(ctx, ['--json']);
            expect(next.exitCode, JSON.stringify(engineError(next))).toBe(0);
            expect(parseJsonOutput<PlanJsonResult>(next)).toMatchObject({ noOp: true });
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'refuses --from a ref other than db off the migration graph, plans the migration that reaches it, then runs the command again',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect(
              (await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json'])).exitCode,
            ).toBe(0);
            expect((await runMigrate(ctx)).exitCode).toBe(0);
            const [initDir] = listAppMigrationBundleDirs(ctx);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbUpdate(ctx)).exitCode).toBe(0);
            const stagingHash = readDbRefHash(ctx);
            copyFileSync(join(refsDir(ctx), 'db.json'), join(refsDir(ctx), 'staging.json'));

            swapContract(ctx, 'contract-phone');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const userArgs = ['--from', 'staging', '--delete', 'User.name', '--name', 'phone'];
            const refused = await refusedPlan(ctx, stagingHash, userArgs, 'staging');
            const [catchUp = '', again = ''] = refused.commands;
            expect(refused.labels).toEqual([
              'Plan a migration to the contract the staging ref points at',
              'Then run the command again',
            ]);
            expect(catchUp).toMatch(new RegExp(`migration plan --from ${initDir} --to staging$`));
            expect(again).toMatch(
              /migration plan --from staging --delete User\.name --name=phone$/,
            );

            const caughtUp = await planMigrationAndSelfEmit(ctx, [
              ...argsOf(catchUp, 'migration plan '),
              '--name',
              'catch-up',
              '--json',
            ]);
            expect(caughtUp.exitCode, JSON.stringify(engineError(caughtUp))).toBe(0);
            expect(parseJsonOutput<PlanJsonResult>(caughtUp).to).toBe(stagingHash);

            const rerun = await planMigrationAndSelfEmit(ctx, [
              ...argsOf(again, 'migration plan '),
              '--json',
            ]);
            expect(rerun.exitCode, JSON.stringify(engineError(rerun))).toBe(0);
            expect(parseJsonOutput<PlanJsonResult>(rerun).from).toBe(stagingHash);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'refuses contract-snapshot-missing when db pointer exists but its store entry is gone',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            await seedDevToShipTrap(ctx);
            stripDbSnapshot(ctx);

            const plan = await runMigrationPlan(ctx, ['--json']);
            expect(plan.exitCode).toBe(2);
            const err = engineError(plan);
            expect(err?.code).toBe('CLI.FILE_NOT_FOUND');
            expect(err?.why).toMatch(/missing its contract snapshot/);
            expect(JSON.stringify(err?.nextActions)).toMatch(/migrations\/snapshots/);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'auto-baseline with extension pack keeps the extension space emit pinned apart from app bundles (pgvector)',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupExtensionJourney(connectionString, createTempDir);
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          expect(existsSync(join(ctx.testDir, 'migrations', 'pgvector', 'refs', 'head.json'))).toBe(
            true,
          );

          const plan = await runMigrationPlan(ctx, ['--name', 'initial', '--json']);
          expect(plan.exitCode).toBe(0);
          const planJson = parseJsonOutput<PlanJsonResult & { emittedExtensionDirs?: unknown[] }>(
            plan,
          );
          expect(planJson.emittedExtensionDirs).toEqual([]);
          expect(listAppMigrationBundleDirs(ctx)).toHaveLength(1);
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'writes nothing when the delta planner refuses after the baseline was planned',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbInit(ctx)).exitCode).toBe(0);

            swapContract(ctx, 'contract-destructive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);

            const plan = await runMigrationPlan(ctx, ['--name', 'blocked-delta', '--json']);
            expect(plan.exitCode).toBe(2);

            expect(listAppMigrationBundleDirs(ctx)).toHaveLength(0);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'dev iteration after db update emits baseline-only and migrate closes the loop',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbInit(ctx)).exitCode).toBe(0);

            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            expect((await runDbUpdate(ctx)).exitCode).toBe(0);

            const dbRefHash = readDbRefHash(ctx);
            const plan = await runMigrationPlan(ctx, ['--name', 'ship-baseline', '--json']);
            expect(plan.exitCode).toBe(0);
            const planJson = parseJsonOutput<PlanJsonResult>(plan);
            expect(planJson.noOp).toBe(false);
            expect(planJson.baselineDir).toBeDefined();
            expect(planJson.dir).toBeUndefined();
            expect(planJson.from).toBe(dbRefHash);
            expect(planJson.to).toBe(dbRefHash);

            const dirs = listAppMigrationBundleDirs(ctx);
            expect(dirs).toHaveLength(1);
            const baselineMeta = readManifest(ctx, dirs[0]!);
            expect(baselineMeta.from).toBeNull();
            expect(baselineMeta.to).toBe(dbRefHash);

            await emitAllAppMigrations(ctx);
            const apply = await runMigrate(ctx, ['--advance-ref', 'db', '--json']);
            expect(apply.exitCode).toBe(0);
            const applyJson = parseJsonOutput<{
              ok: boolean;
              migrationsApplied: number;
              signatureHash: string;
              advancedRef: { name: string; hash: string } | null;
            }>(apply);
            expect(applyJson.ok).toBe(true);
            expect(applyJson.migrationsApplied).toBe(0);
            expect(applyJson.signatureHash).toBe(dbRefHash);
            expect(applyJson.advancedRef).toEqual({ name: 'db', hash: dbRefHash });
            expect(readDbRefHash(ctx)).toBe(dbRefHash);
            expect(dbRefSnapshotExists(ctx)).toBe(true);
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'explicit --from db matches implicit default resolution',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withJourney(createTempDir, connectionString, async (ctx) => {
            await seedDevToShipTrap(ctx);

            const implicit = await runMigrationPlan(ctx, [
              '--name',
              'implicit',
              '--delete',
              'User.name',
              '--json',
            ]);
            expect(implicit.exitCode).toBe(0);
            const implicitJson = parseJsonOutput<PlanJsonResult>(implicit);

            const ctx2 = setupJourney({ connectionString, createTempDir });
            await seedDevToShipTrap(ctx2);
            const explicit = await runMigrationPlan(ctx2, [
              '--from',
              'db',
              '--name',
              'explicit',
              '--delete',
              'User.name',
              '--json',
            ]);
            expect(explicit.exitCode).toBe(0);
            const explicitJson = parseJsonOutput<PlanJsonResult>(explicit);

            expect(explicitJson.from).toBe(implicitJson.from);
            expect(explicitJson.to).toBe(implicitJson.to);
            expect(Boolean(explicitJson.baselineDir)).toBe(Boolean(implicitJson.baselineDir));
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
