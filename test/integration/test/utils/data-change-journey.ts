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

/**
 * Changes rows with a migration from a contract to itself on a target whose `dataTransform`, if it has one, takes no `invariantId`: without an id on the operation, `node migration.ts` refuses it; with one, the commands `db migrate` prints run it.
 */
export async function dataChangeRunsThroughARef(
  ctx: JourneyContext,
  target: {
    /** Names `migration.ts` imports besides those the scaffold does. */
    readonly imports: string;
    readonly operation: (invariant: string) => string;
    readonly seed: () => Promise<void>;
    readonly emails: () => Promise<unknown>;
    readonly recordedInvariants: () => Promise<unknown>;
  },
): Promise<void> {
  expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
  const init = await planMigrationAndSelfEmit(ctx, ['--name', 'init']);
  expect(init.exitCode, `plan: ${init.stderr}`).toBe(0);
  const initial = latestMigrationDirName(ctx);
  expect((await runRef(ctx, ['set', 'production', initial])).exitCode, 'create the ref').toBe(0);
  const first = await runMigrate(ctx, ['--to', 'production']);
  expect(first.exitCode, `first deploy: ${first.stderr}`).toBe(0);
  await target.seed();

  const created = await runMigrationNew(ctx, ['--from', 'production', '--name', 'fill_values']);
  expect(created.exitCode, `migration new: ${created.stderr}`).toBe(0);
  const dir = join(appMigrationsDir(ctx), latestMigrationDirName(ctx));
  const migrationTs = join(dir, 'migration.ts');
  const scaffold = readFileSync(migrationTs, 'utf-8');
  const write = (invariant: string) => {
    const filled = scaffold
      .replace(
        /import \{([^}]*)\} from ('[^']*\/migration')/,
        `import {$1, ${target.imports} } from $2`,
      )
      .replace(/return \[\s*\]/, `return [${target.operation(invariant)}]`);
    expect(filled, 'the scaffold takes the operation').toContain('fill-values');
    writeFileSync(migrationTs, filled);
  };

  write('');
  const refused = await selfEmitMigration(ctx, ['--dir', dir]);
  expect(refused.exitCode, 'without an invariantId').toBe(1);
  expect(refused.stderr).toContain('MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT');

  write("invariantId: 'values-filled',");
  const emitted = await selfEmitMigration(ctx, ['--dir', dir]);
  expect(emitted.exitCode, `node migration.ts: ${emitted.stderr}`).toBe(0);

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
