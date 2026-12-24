/**
 * A migration that changes only data, taken through the commands that used to skip it in silence.
 *
 * It starts and ends at the ref's contract, so a deploy to the ref runs it only when the ref requires
 * its invariant. Each command says so, and the commands it prints, run as printed, make the deploy run it.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineDiagnostics,
  latestMigrationDirName,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runMigrate,
  runMigrationNew,
  runMigrationStatus,
  runOnEngine,
  runRef,
  selfEmitMigration,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';
import { postgresDataMigrationHeader } from '../utils/journey-workspace-helpers';

const FILLED = 'filled@example.com';

function dataMigration(hash: string, invariant: string): string {
  return `${postgresDataMigrationHeader(hash)}
export default class M extends Migration {
  override describe() {
    return { from: ${JSON.stringify(hash)}, to: ${JSON.stringify(hash)} };
  }

  override get operations() {
    return [
      this.dataTransform(endContract, 'fill-values', {
        ${invariant}
        check: () => db.public.user.select('id').where((f, fns) => fns.ne(f.email, '${FILLED}')).limit(1),
        run: () => db.public.user.update({ email: '${FILLED}' }).where((f, fns) => fns.ne(f.email, '${FILLED}')),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
`;
}

function printedCommands(diagnostic: Diagnostic | undefined): readonly string[] {
  return (diagnostic?.nextActions ?? []).flatMap(({ command }) =>
    command === undefined ? [] : [command],
  );
}

withTempDir(({ createTempDir }) => {
  describe('a data change the ref does not require', () => {
    const db = useDevDatabase();

    it(
      'is named by every command that leaves it out, and runs once the printed commands are run',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
        const emails = async () =>
          (await sql(db.connectionString, 'SELECT email FROM "public"."user"')).rows;

        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        const init = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
        expect(init.exitCode, 'plan init').toBe(0);
        const hash = parseJsonOutput<{ to: string }>(init).to;
        expect((await runRef(ctx, ['set', 'production', hash])).exitCode, 'create the ref').toBe(0);
        expect((await runMigrate(ctx, ['--to', 'production'])).exitCode, 'first deploy').toBe(0);
        await sql(
          db.connectionString,
          `INSERT INTO "public"."user" (id, email) VALUES (1, 'old@example.com')`,
        );

        const created = await runMigrationNew(ctx, [
          '--from',
          'production',
          '--name',
          'fill_values',
        ]);
        expect(created.exitCode, `migration new: ${created.stderr}`).toBe(0);
        const dirName = latestMigrationDirName(ctx);
        const dir = join(ctx.testDir, 'migrations', 'app', dirName);
        const written = readFileSync(join(dir, 'migration.json'), 'utf-8');

        writeFileSync(join(dir, 'migration.ts'), dataMigration(hash, ''));
        const refused = await selfEmitMigration(ctx, ['--dir', dir]);
        expect(refused.exitCode, 'node migration.ts without an invariantId').toBe(1);
        expect(refused.stderr).toContain('MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT');
        expect(readFileSync(join(dir, 'migration.json'), 'utf-8')).toBe(written);

        writeFileSync(
          join(dir, 'migration.ts'),
          dataMigration(hash, "invariantId: 'values-filled',"),
        );
        const emitted = await selfEmitMigration(ctx, ['--dir', dir]);
        expect(emitted.exitCode, `node migration.ts: ${emitted.stderr}`).toBe(0);

        const steps = {
          'migration ref set': await runRef(ctx, ['set', 'production', dirName]),
          'db migrate --dry-run': await runMigrate(ctx, ['--dry-run', '--to', 'production']),
          'db migrate': await runMigrate(ctx, ['--to', 'production']),
          'migration status': await runMigrationStatus(ctx, ['--to', 'production']),
        };
        for (const [step, run] of Object.entries(steps)) {
          expect(run.exitCode, `${step}: ${run.stderr}`).toBe(0);
          expect(
            engineDiagnostics(run).map(({ code, severity }) => ({ code, severity })),
            step,
          ).toEqual([{ code: 'MIGRATION.DATA_CHANGE_NOT_REQUIRED', severity: 'warn' }]);
          expect(run.stderr, step).toContain(
            'migration ref invariant add production values-filled',
          );
        }
        expect(await emails(), 'nothing ran yet').toEqual([{ email: 'old@example.com' }]);

        const [warning] = engineDiagnostics(steps['db migrate']);
        const commands = printedCommands(warning);
        expect(commands).toHaveLength(2);
        for (const command of commands) {
          const [, ...argv] = command.split(' ');
          const run = await runOnEngine(ctx, argv);
          expect(run.exitCode, `${command}: ${run.stderr}`).toBe(0);
          expect(engineDiagnostics(run), command).toEqual([]);
        }
        expect(await emails(), 'the deploy ran the data change').toEqual([{ email: FILLED }]);

        expect(engineDiagnostics(await runMigrationStatus(ctx)), 'status after').toEqual([]);
        expect(
          engineDiagnostics(await runRef(ctx, ['set', 'production', dirName])),
          'ref set after',
        ).toEqual([]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
