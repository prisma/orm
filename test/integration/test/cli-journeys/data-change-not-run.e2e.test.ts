/**
 * A migration that changes only data, taken through the commands that used to skip it in silence.
 *
 * It starts and ends at the ref's contract, so a deploy to the ref runs it only when the ref requires
 * its invariant. Each command says so, and the commands it prints, run as printed, make the deploy run it.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import { readRef } from '@prisma/orm-toolchain/migration-tools/refs';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type ContractVariant,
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
  swapContract,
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
          ).toEqual([{ code: 'MIGRATION.DATA_CHANGE_NOT_RUN', severity: 'warn' }]);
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

  describe("a deploy through the control API's `migrate`", () => {
    const db = useDevDatabase();

    it(
      'names the data change it leaves out, on a new and on an up-to-date database, until the printed commands have run it',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        const init = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
        const { to: hash } = parseJsonOutput<{ to: string }>(init);
        expect((await runRef(ctx, ['set', 'production', hash])).exitCode, 'create the ref').toBe(0);
        const created = await runMigrationNew(ctx, ['--from', hash, '--name', 'fill_values']);
        expect(created.exitCode, `migration new: ${created.stderr}`).toBe(0);
        const dirName = latestMigrationDirName(ctx);
        const migrationsDir = join(ctx.testDir, 'migrations');
        const dir = join(migrationsDir, 'app', dirName);
        writeFileSync(
          join(dir, 'migration.ts'),
          dataMigration(hash, "invariantId: 'values-filled',"),
        );
        const emitted = await selfEmitMigration(ctx, ['--dir', dir]);
        expect(emitted.exitCode, `node migration.ts: ${emitted.stderr}`).toBe(0);

        async function deploy() {
          const ref = await readRef(join(migrationsDir, 'app', 'refs'), 'production');
          const client = createPostgresControlClient({ connection: db.connectionString });
          const result = await client
            .migrate({
              contract: JSON.parse(
                readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'),
              ),
              migrationsDir,
              invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
              target: { kind: 'ref', ref: { name: 'production', ...ref } },
            })
            .finally(() => client.close());
          if (!result.ok) throw result.failure;
          return result.value;
        }
        const skipped = {
          code: 'MIGRATION.DATA_CHANGE_NOT_RUN',
          severity: 'warn',
          summary: `This deploy did not run migration ${dirName}`,
        };

        expect(await deploy(), 'new').toMatchObject({
          migrationsApplied: 1,
          diagnostics: [skipped],
        });
        await sql(
          db.connectionString,
          `INSERT INTO "public"."user" (id, email) VALUES (1, 'old@example.com')`,
        );
        const upToDate = await deploy();
        expect(upToDate, 'up to date').toMatchObject({
          migrationsApplied: 0,
          diagnostics: [skipped],
        });

        const commands = printedCommands(upToDate.diagnostics?.[0]);
        expect(commands).toEqual([
          '{bin} migration ref invariant add production values-filled',
          '{bin} db migrate --to production',
        ]);
        for (const command of commands) {
          const run = await runOnEngine(ctx, command.replace('{bin} ', '').split(' '));
          expect(run.exitCode, `${command}: ${run.stderr}`).toBe(0);
        }
        const { rows } = await sql(db.connectionString, 'SELECT email FROM "public"."user"');
        expect(rows).toEqual([{ email: FILLED }]);
        expect(await deploy(), 'nothing left to report').not.toHaveProperty('diagnostics');
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe.each([
    { to: ['--to', 'production'], name: 'to a ref' },
    { to: [], name: 'to the emitted contract' },
  ])('two data changes a deploy $name would leave behind', ({ to }) => {
    const db = useDevDatabase();

    it(
      'are named by its dry run, and every printed command, run in order, runs both',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
        const production = async (hash: string) =>
          expect((await runRef(ctx, ['set', 'production', hash])).exitCode, 'move the ref').toBe(0);

        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        const init = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
        const firstHash = parseJsonOutput<{ to: string }>(init).to;
        await production(firstHash);
        expect((await runMigrate(ctx, ['--to', 'production'])).exitCode, 'first deploy').toBe(0);
        await sql(
          db.connectionString,
          `INSERT INTO "public"."user" (id, email) VALUES (1, 'old@example.com')`,
        );

        async function fill(hash: string, id: string): Promise<void> {
          const created = await runMigrationNew(ctx, ['--from', hash, '--name', id]);
          expect(created.exitCode, `migration new: ${created.stderr}`).toBe(0);
          const dir = join(ctx.testDir, 'migrations', 'app', latestMigrationDirName(ctx));
          writeFileSync(
            join(dir, 'migration.ts'),
            dataMigration(hash, `invariantId: '${id}',`).replaceAll(FILLED, `${id}@example.com`),
          );
          const emitted = await selfEmitMigration(ctx, ['--dir', dir]);
          expect(emitted.exitCode, `node migration.ts: ${emitted.stderr}`).toBe(0);
        }

        async function next(variant: ContractVariant, from: string): Promise<string> {
          swapContract(ctx, variant);
          expect((await runContractEmit(ctx)).exitCode, `emit ${variant}`).toBe(0);
          const args = ['--name', `to_${variant}`, '--from', from, '--json'];
          const plan = await planMigrationAndSelfEmit(ctx, args);
          expect(plan.exitCode, `plan: ${plan.stderr}`).toBe(0);
          return parseJsonOutput<{ to: string }>(plan).to;
        }

        await fill(firstHash, 'fill-one');
        const secondHash = await next('contract-additive', firstHash);
        await fill(secondHash, 'fill-two');
        const lastHash = await next('contract-v3', secondHash);
        await production(lastHash);

        const dryRun = await runMigrate(ctx, ['--dry-run', ...to]);
        const warnings = engineDiagnostics(dryRun);
        expect(warnings.map(({ severity, meta }) => [severity, meta?.['invariants']])).toEqual([
          ['warn', ['fill-one']],
          ['warn', ['fill-two']],
        ]);

        for (const command of warnings.flatMap(printedCommands)) {
          const argv = command.replace('<ref>', 'fills').split(' ').slice(1);
          const run = await runOnEngine(ctx, argv);
          expect(run.exitCode, `${command}: ${run.stderr}`).toBe(0);
        }
        const deploy = await runMigrate(ctx, to);
        expect(deploy.exitCode, `the deploy: ${deploy.stderr}`).toBe(0);
        expect(engineDiagnostics(deploy)).toEqual([]);

        const rows = await sql(db.connectionString, 'SELECT email FROM "public"."user"');
        expect(rows.rows).toEqual([{ email: 'fill-two@example.com' }]);
        const signature = await sql(
          db.connectionString,
          `SELECT core_hash, invariants FROM "prisma"."signatures" WHERE space = 'app'`,
        );
        expect(signature.rows).toEqual([
          { core_hash: lastHash, invariants: ['fill-one', 'fill-two'] },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
