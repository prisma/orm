/**
 * Previewing a merged branch's deploy with `db migrate --dry-run --to production` against the
 * database the deploy will run on. The database is at main's production contract and has had
 * main's data changes. The preview reads both from it, so a correct merge passes, and a wrong one
 * names the data change no migration on the route provides, never one the database has had.
 */

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runMigrate,
  runMigrationNew,
  selfEmitMigration,
  setupJourney,
  swapContract,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';
import { postgresDataMigrationHeader } from '../utils/journey-workspace-helpers';

const MAIN_DATA_CHANGES = ['main-a', 'main-b'];

function writeRef(
  ctx: JourneyContext,
  name: string,
  ref: { readonly hash: string; readonly invariants: readonly string[] },
): void {
  const refsDir = join(ctx.testDir, 'migrations', 'app', 'refs');
  mkdirSync(refsDir, { recursive: true });
  writeFileSync(
    join(refsDir, `${name}.json`),
    `${JSON.stringify({ formatVersion: 1, ...ref }, null, 2)}\n`,
  );
}

/** Writes a migration at `hash` that changes no schema and provides the data change `invariantId`. */
async function dataChange(ctx: JourneyContext, hash: string, invariantId: string): Promise<void> {
  const created = await runMigrationNew(ctx, ['--name', invariantId, '--from', hash]);
  expect(created.exitCode, `migration new ${invariantId}: ${created.stderr}`).toBe(0);
  const migrationsDir = join(ctx.testDir, 'migrations', 'app');
  const dir = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(`_${invariantId.replaceAll('-', '_')}`))
    .at(-1);
  expect(dir, `the directory of ${invariantId}`).toBeDefined();
  const migrationDir = join(migrationsDir, dir ?? '');
  writeFileSync(
    join(migrationDir, 'migration.ts'),
    `${postgresDataMigrationHeader(hash)}
export default class M extends Migration {
  override describe() {
    return { from: ${JSON.stringify(hash)}, to: ${JSON.stringify(hash)} };
  }

  override get operations() {
    return [
      this.dataTransform(endContract, '${invariantId}', {
        invariantId: '${invariantId}',
        check: () => db.public.user.select('id').where((f, fns) => fns.eq(f.id, -1)).limit(1),
        run: () => db.public.user.update({ email: 'unused' }).where((f, fns) => fns.eq(f.id, -1)),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
`,
  );
  const emitted = await selfEmitMigration(ctx, ['--dir', migrationDir]);
  expect(emitted.exitCode, `emit ${invariantId}: ${emitted.stderr}`).toBe(0);
}

/** Emits `variant` and plans a migration to it from `from`, returning the contract it ends at. */
async function planned(
  ctx: JourneyContext,
  variant: Parameters<typeof swapContract>[1],
  from: string,
  name: string,
): Promise<string> {
  swapContract(ctx, variant);
  expect((await runContractEmit(ctx)).exitCode, `emit ${variant}`).toBe(0);
  const plan = await planMigrationAndSelfEmit(ctx, ['--name', name, '--from', from, '--json']);
  expect(plan.exitCode, `plan ${name}: ${plan.stderr}`).toBe(0);
  return parseJsonOutput<{ to: string }>(plan).to;
}

interface DryRunJson {
  readonly migrations: readonly { readonly dirName: string }[];
}

withTempDir(({ createTempDir }) => {
  describe('a dry run of a merged branch against the database it deploys to', () => {
    const db = useDevDatabase();

    it(
      'passes a correct merge, and refuses a wrong one without naming a data change the database has had',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });

        expect((await runContractEmit(ctx)).exitCode, 'emit main').toBe(0);
        const init = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
        expect(init.exitCode, 'plan init').toBe(0);
        const main = parseJsonOutput<{ to: string }>(init).to;
        for (const id of MAIN_DATA_CHANGES) {
          await dataChange(ctx, main, id);
        }
        writeRef(ctx, 'main-production', {
          hash: main,
          invariants: MAIN_DATA_CHANGES,
        });
        const deployedMain = await runMigrate(ctx, ['--to', 'main-production']);
        expect(deployedMain.exitCode, `deploy main: ${deployedMain.stderr}`).toBe(0);

        const branch = await planned(ctx, 'contract-phone', main, 'add-phone');
        await dataChange(ctx, branch, 'branch-x');
        writeRef(ctx, 'production', {
          hash: branch,
          invariants: [...MAIN_DATA_CHANGES, 'branch-x'],
        });

        const correct = await runMigrate(ctx, ['--dry-run', '--to', 'production', '--json']);
        expect(correct.exitCode, `correct merge: ${correct.stdout}\n${correct.stderr}`).toBe(0);
        expect(
          parseJsonOutput<DryRunJson>(correct).migrations.map(({ dirName }) =>
            dirName.replace(/^\d+T\d+_/, ''),
          ),
        ).toEqual(['add_phone', 'branch_x']);

        const sibling = await planned(ctx, 'contract-additive', main, 'side');
        await dataChange(ctx, sibling, 'side-y');
        writeRef(ctx, 'production', {
          hash: branch,
          invariants: [...MAIN_DATA_CHANGES, 'branch-x', 'side-y'],
        });

        const wrong = await runMigrate(ctx, ['--dry-run', '--to', 'production', '--json']);
        expect(wrong.exitCode, `wrong merge: ${wrong.stdout}`).toBe(2);
        expect(wrong.envelope).toMatchObject({
          ok: false,
          error: { code: 'MIGRATION.NO_INVARIANT_PATH' },
        });
        const missing =
          wrong.envelope?.ok === false ? (wrong.envelope.error.meta?.['missing'] as unknown) : [];
        expect(missing).toContain('side-y');
        expect(missing).not.toEqual(expect.arrayContaining([expect.stringMatching(/^main-/)]));
      },
      timeouts.spinUpPpgDev,
    );
  });
});
