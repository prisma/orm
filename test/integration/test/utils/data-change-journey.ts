import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { expect } from 'vitest';
import { writeProjectManifest } from './cli-test-helpers';
import {
  appMigrationsDir,
  engineDiagnostics,
  type JourneyContext,
  latestMigrationDirName,
  planMigrationAndSelfEmit,
  runContractEmit,
  runMigrate,
  runMigrationNew,
  runOnEngine,
  runRef,
  selfEmitMigration,
} from './journey-test-helpers';

const PSL = `// use prisma-8

model User {
  id    Int    @id
  email String
}
`;

export const FILLED_EMAIL = 'filled@example.com';

/** A project in `testDir` whose config is `configFixture`, with `database` in place of `placeholder`. */
export function dataChangeProject(
  testDir: string,
  configFixture: string,
  placeholder: string,
  database: string,
): JourneyContext {
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(configFixture, 'utf-8').replace(placeholder, () => database);
  writeFileSync(configPath, config, 'utf-8');
  writeFileSync(join(testDir, 'contract.prisma'), PSL, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir };
}

interface DataChangeTarget {
  /** Names `migration.ts` imports besides those the scaffold does. */
  readonly imports: string;
  readonly operation: (invariant: string) => string;
  readonly seed: () => Promise<void>;
  readonly emails: () => Promise<unknown>;
  readonly recordedInvariants: () => Promise<unknown>;
}

/** Deploys the first contract to `production`, and seeds a row a later migration changes. */
async function deployAndSeed(ctx: JourneyContext, target: DataChangeTarget): Promise<void> {
  expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
  const init = await planMigrationAndSelfEmit(ctx, ['--name', 'init']);
  expect(init.exitCode, `plan: ${init.stderr}`).toBe(0);
  const initial = latestMigrationDirName(ctx);
  expect((await runRef(ctx, ['set', 'production', initial])).exitCode, 'create the ref').toBe(0);
  const first = await runMigrate(ctx, ['--to', 'production']);
  expect(first.exitCode, `first deploy: ${first.stderr}`).toBe(0);
  await target.seed();
}

/** Scaffolds a migration from `production`'s contract to itself; the result puts the target's operation in it, with `invariant`, and runs the file. */
async function newDataMigration(ctx: JourneyContext, target: DataChangeTarget, name: string) {
  const created = await runMigrationNew(ctx, ['--from', 'production', '--name', name]);
  expect(created.exitCode, `migration new: ${created.stderr}`).toBe(0);
  const dir = join(appMigrationsDir(ctx), latestMigrationDirName(ctx));
  const migrationTs = join(dir, 'migration.ts');
  const scaffold = readFileSync(migrationTs, 'utf-8');
  return (invariant: string) => {
    const filled = scaffold
      .replace(
        /import \{([^}]*)\} from ('[^']*\/migration')/,
        `import {$1, ${target.imports} } from $2`,
      )
      .replace(/return \[\s*\]/, `return [${target.operation(invariant)}]`);
    expect(filled, 'the scaffold takes the operation').toContain('fill-values');
    writeFileSync(migrationTs, filled);
    return selfEmitMigration(ctx, ['--dir', dir]);
  };
}

/**
 * Changes rows with a migration from a contract to itself, on a target whose `dataTransform`, if it has one, takes no `invariantId`: without an id on the operation, `node migration.ts` refuses it; with one, the commands `db migrate` prints run it.
 */
export async function dataChangeRunsThroughARef(
  ctx: JourneyContext,
  target: DataChangeTarget,
): Promise<void> {
  await deployAndSeed(ctx, target);
  const emit = await newDataMigration(ctx, target, 'fill_values');

  const refused = await emit('');
  expect(refused.exitCode, 'without an invariantId').toBe(1);
  expect(refused.stderr).toContain('MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT');

  const emitted = await emit("invariantId: 'values-filled',");
  expect(emitted.exitCode, `node migration.ts: ${emitted.stderr}`).toBe(0);
  expect(emitted.stdout).toContain('migration ref invariant add <ref> values-filled');

  const skipped = await runMigrate(ctx, ['--to', 'production']);
  expect(await target.emails(), 'not run yet').toEqual(['old@example.com']);
  const [warning] = engineDiagnostics(skipped);
  for (const { command } of warning?.nextActions ?? []) {
    if (command === undefined) continue;
    const run = await runOnEngine(ctx, command.split(' ').slice(1));
    expect(run.exitCode, `${command}: ${run.stderr}`).toBe(0);
  }

  expect({
    emails: await target.emails(),
    invariants: await target.recordedInvariants(),
  }).toEqual({ emails: [FILLED_EMAIL], invariants: ['values-filled'] });
}

/** Leaves the contract of a skipped data change behind on `production`, then writes the change again with the steps the error reference gives. `staging` requires the first migration's id, so a promotion refuses unless the change was written again with the same id. */
export async function dataChangeIsWrittenAgain(
  ctx: JourneyContext,
  target: DataChangeTarget,
): Promise<void> {
  const run = async (...argv: readonly string[]) => {
    const result = await runOnEngine(ctx, argv);
    expect(result.exitCode, `${argv.join(' ')}: ${result.stderr}`).toBe(0);
    return result;
  };
  const writeDataChange = async (name: string) => {
    const emitted = await (await newDataMigration(ctx, target, name))(
      "invariantId: 'values-filled',",
    );
    expect(emitted.exitCode, `node migration.ts: ${emitted.stderr}`).toBe(0);
  };
  await deployAndSeed(ctx, target);
  await writeDataChange('fill_values');
  await run('migration', 'ref', 'set', 'staging', latestMigrationDirName(ctx));
  await run('migration', 'ref', 'invariant', 'add', 'staging', 'values-filled');

  writeFileSync(
    join(ctx.testDir, 'contract.prisma'),
    PSL.replace('  email String\n', '  email String\n  name  String?\n'),
  );
  await run('contract', 'emit');
  const next = await planMigrationAndSelfEmit(ctx, ['--from', 'production', '--name', 'next']);
  expect(next.exitCode, `plan: ${next.stderr}`).toBe(0);
  await run('migration', 'ref', 'set', 'production', latestMigrationDirName(ctx));
  const deploy = await run('db', 'migrate', '--to', 'production');
  expect(await target.emails(), 'the deploy left the change behind').toEqual(['old@example.com']);
  expect(engineDiagnostics(deploy)[0]?.nextActions[0]?.label).toContain(
    'write it again, with the same `invariantId`,',
  );

  await writeDataChange('values_filled');
  const again = latestMigrationDirName(ctx);
  const { providedInvariants } = JSON.parse(
    readFileSync(join(appMigrationsDir(ctx), again, 'migration.json'), 'utf-8'),
  );
  await run('migration', 'ref', 'invariant', 'add', 'production', ...providedInvariants);
  await run('db', 'migrate', '--to', 'production');
  await run('migration', 'ref', 'set', 'staging', again);
  await run('migration', 'ref', 'set', 'production', 'staging');
  await run('db', 'migrate', '--to', 'production');

  expect({
    emails: await target.emails(),
    invariants: await target.recordedInvariants(),
  }).toEqual({ emails: [FILLED_EMAIL], invariants: ['values-filled'] });
}
