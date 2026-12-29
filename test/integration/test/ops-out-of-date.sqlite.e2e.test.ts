/**
 * A migration whose `migration.ts` was edited and not run again (SQLite). `ops.json` still holds the
 * earlier operations, so `db migrate`, its dry run and the control API refuse it before any
 * project migration runs, and `migration check` reports it.
 */

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteControlClient } from '@internal/sqlite/control';
import { join } from 'pathe';
import { beforeEach, describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from './utils/cli-test-helpers';
import {
  appMigrationsDir,
  type EngineCommandResult,
  engineDiagnostics,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runMigrate,
  runMigrationCheck,
  runMigrationPlan,
  runMigrationShow,
  selfEmitMigration,
  sqlitePslConfigFixture,
  timeouts,
} from './utils/journey-test-helpers';

const psl = (...fields: readonly string[]) =>
  `// use prisma-8\n\nmodel Person {\n  id Int @id @default(autoincrement())\n${fields.map((field) => `  ${field}\n`).join('')}}\n`;

const COPY_NAMES = `rawSql({
        id: 'data.fill_display_name',
        label: 'Copy name into displayName',
        operationClass: 'data',
        target: { id: 'sqlite' },
        precheck: [],
        execute: [{ description: 'copy name', sql: 'UPDATE "Person" SET "displayName" = "name"' }],
        postcheck: [],
      }),
    ];`;

type Journey = JourneyContext & { readonly dbPath: string };

function succeeded(result: {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}) {
  expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0);
}

async function emitAndPlan(ctx: Journey, name: string, contract: string, ...args: string[]) {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), contract);
  succeeded(await runContractEmit(ctx));
  succeeded(await runMigrationPlan(ctx, ['--name', name, ...args]));
  return latestMigrationDirName(ctx);
}

function query(ctx: Journey, sql: string): readonly unknown[] {
  const db = new DatabaseSync(ctx.dbPath);
  try {
    return db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

function databaseContent(ctx: Journey) {
  return {
    schema: query(ctx, 'SELECT name, sql FROM sqlite_schema ORDER BY name'),
    people: query(ctx, 'SELECT * FROM "Person" ORDER BY id'),
    signatures: query(ctx, 'SELECT * FROM prisma_signatures'),
    ledger: query(ctx, 'SELECT * FROM prisma_ledger'),
  };
}

/** The command of the prisma-8 skill that puts the earlier text back into `migration.ts`. */
function undoCommandFor(packageDir: string): string {
  const skill = readFileSync(
    join(import.meta.dirname, '../../../skills/prisma-8/references/deployed-migrations.md'),
    'utf-8',
  );
  const commands = skill.match(/^ *node -e .*ops\.source\.json.* <package dir>$/gm) ?? [];
  expect(commands).toHaveLength(1);
  return commands.join().replace('<package dir>', () => `"${packageDir}"`);
}

const errorOf = (result: EngineCommandResult) => engineError(result)?.code;

withTempDir(({ createTempDir }) => {
  describe('a migration.ts edited after ops.json was written from it', {
    timeout: timeouts.spinUpPpgDev,
  }, () => {
    let ctx: Journey;
    let dirName: string;
    let migrationDir: string;

    const edit = (from: string, to: string) => {
      const file = join(migrationDir, 'migration.ts');
      const source = readFileSync(file, 'utf-8');
      expect(source).toContain(from);
      writeFileSync(
        file,
        source.replace(from, () => to),
      );
    };
    const addCopyStep = () => {
      edit('Migration, MigrationCLI', 'Migration, MigrationCLI, rawSql');
      edit('    ];', `      ${COPY_NAMES}`);
    };
    const metadata = () =>
      JSON.parse(readFileSync(join(migrationDir, 'migration.json'), 'utf-8')) as {
        readonly migrationHash: string;
      };
    const run = (...args: string[]) => selfEmitMigration(ctx, ['--dir', migrationDir, ...args]);
    const migrateThroughControlApi = async () => {
      const client = createSqliteControlClient({ connection: ctx.dbPath });
      return client
        .migrate({
          contract: JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8')),
          migrationsDir: join(ctx.testDir, 'migrations'),
          invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
        })
        .finally(() => client.close());
    };

    beforeEach(async () => {
      const testDir = createTempDir();
      const dbPath = join(testDir, 'journey.db');
      const configPath = join(testDir, 'prisma.config.ts');
      writeFileSync(
        configPath,
        readFileSync(sqlitePslConfigFixture, 'utf-8').replace('{{DB_PATH}}', () => dbPath),
      );
      writeProjectManifest(testDir);
      ctx = { testDir, configPath, outputDir: testDir, dbPath };
      const origin = await emitAndPlan(ctx, 'init', psl('name String'));
      succeeded(await runMigrate(ctx));
      query(ctx, `INSERT INTO "Person" ("name") VALUES ('Ada'), ('Grace')`);
      dirName = await emitAndPlan(
        ctx,
        'display_name',
        psl('name String', 'displayName String?'),
        '--from',
        origin,
      );
      migrationDir = join(appMigrationsDir(ctx), dirName);
    }, timeouts.spinUpPpgDev);

    it('is refused and reported until it is run, and then both names are copied', async () => {
      addCopyStep();
      const before = databaseContent(ctx);

      const migrated = await runMigrate(ctx, ['--json']);
      const dryRun = await runMigrate(ctx, ['--dry-run', '--json']);
      const throughControlApi = await migrateThroughControlApi();
      const checked = await runMigrationCheck(ctx);
      const checkedAlone = await runMigrationCheck(ctx, [dirName]);

      expect({
        migrated: [migrated.exitCode, errorOf(migrated)],
        dryRun: [dryRun.exitCode, errorOf(dryRun)],
        throughControlApi: throughControlApi.ok ? undefined : throughControlApi.failure.code,
        checked: [checked.exitCode, engineDiagnostics(checked).map(({ code }) => code)],
        checkedAlone: [
          checkedAlone.exitCode,
          engineDiagnostics(checkedAlone).map(({ code }) => code),
        ],
      }).toEqual({
        migrated: [2, 'MIGRATION.OPS_OUT_OF_DATE'],
        dryRun: [2, 'MIGRATION.OPS_OUT_OF_DATE'],
        throughControlApi: 'MIGRATION.OPS_OUT_OF_DATE',
        checked: [4, ['MIGRATION.CHECK_OPS_OUT_OF_DATE']],
        checkedAlone: [4, ['MIGRATION.CHECK_OPS_OUT_OF_DATE']],
      });
      expect(databaseContent(ctx)).toEqual(before);

      succeeded(await run());
      succeeded(await runMigrationCheck(ctx));
      succeeded(await runMigrate(ctx));
      expect(query(ctx, 'SELECT "name", "displayName" FROM "Person" ORDER BY id')).toEqual([
        { name: 'Ada', displayName: 'Ada' },
        { name: 'Grace', displayName: 'Grace' },
      ]);
    });

    it('is reported but stops no db migrate once the database has applied it', async () => {
      succeeded(await runMigrate(ctx));
      addCopyStep();
      succeeded(await runMigrate(ctx));

      const later = await emitAndPlan(
        ctx,
        'nickname',
        psl('name String', 'displayName String?', 'nickname String?'),
        '--from',
        dirName,
      );
      succeeded(await runMigrate(ctx));
      expect(query(ctx, 'SELECT "nickname" FROM "Person"')).toHaveLength(2);
      expect((await runMigrationCheck(ctx, [later])).exitCode).toBe(0);
      expect(engineDiagnostics(await runMigrationCheck(ctx)).map(({ where }) => where)).toEqual([
        { path: `migrations/app/${dirName}/migration.ts` },
      ]);
    });

    it('keeps its hash when it is run after a refactoring, and changes it after an added step', async () => {
      const planned = metadata().migrationHash;
      edit('export default class M', "const COLUMN = 'displayName';\n\nexport default class M");
      edit("name: 'displayName'", 'name: COLUMN');
      expect(errorOf(await runMigrate(ctx, ['--json']))).toBe('MIGRATION.OPS_OUT_OF_DATE');

      const preview = await run('--dry-run');
      succeeded(preview);
      expect(preview.stdout).toContain(`"migrationHash": "${planned}"`);
      expect(errorOf(await runMigrate(ctx, ['--json']))).toBe('MIGRATION.OPS_OUT_OF_DATE');
      succeeded(await run());
      expect(metadata().migrationHash).toBe(planned);

      addCopyStep();
      succeeded(await run());
      expect(metadata().migrationHash).not.toBe(planned);
      succeeded(await runMigrate(ctx));
    });

    it('gets its earlier text back from the command in the prisma-8 skill', async () => {
      const file = join(migrationDir, 'migration.ts');
      const planned = readFileSync(file, 'utf-8');
      addCopyStep();
      expect((await runMigrationCheck(ctx)).exitCode).toBe(4);

      execFileSync('sh', ['-c', undoCommandFor(migrationDir)]);

      expect(readFileSync(file, 'utf-8')).toBe(planned);
      succeeded(await runMigrationCheck(ctx));
    });

    it('gets it back after it was run too, once the three generated files are restored', async () => {
      const generated = ['migration.json', 'ops.json', 'ops.source.json'];
      const contents = (names: readonly string[]) =>
        names.map((name) => readFileSync(join(migrationDir, name), 'utf-8'));
      const planned = contents([...generated, 'migration.ts']);
      addCopyStep();
      succeeded(await run());
      expect(contents(generated)).not.toEqual(planned.slice(0, 3));
      const dryRunKeepsTheHash = async () => {
        const preview = await run('--dry-run');
        succeeded(preview);
        return preview.stdout.includes(`"migrationHash": "${metadata().migrationHash}"`);
      };
      expect(await dryRunKeepsTheHash()).toBe(true);

      for (const [index, name] of generated.entries()) {
        writeFileSync(join(migrationDir, name), planned[index] ?? '');
      }
      expect(await dryRunKeepsTheHash()).toBe(false);
      execFileSync('sh', ['-c', undoCommandFor(migrationDir)]);

      expect(contents([...generated, 'migration.ts'])).toEqual(planned);
      succeeded(await runMigrationCheck(ctx));
    });

    describe('passes when Prisma cannot tell', () => {
      const source = () => join(migrationDir, 'ops.source.json');
      const rewriteSource = (change: Record<string, unknown>) =>
        writeFileSync(
          source(),
          JSON.stringify({ ...JSON.parse(readFileSync(source(), 'utf-8')), ...change }),
        );

      it.each<[string, () => void]>([
        ['it has no migration.ts', () => rmSync(join(migrationDir, 'migration.ts'))],
        ['it has no ops.source.json', () => rmSync(source())],
        ['ops.source.json has a higher version', () => rewriteSource({ formatVersion: 2 })],
        [
          'the text in ops.source.json does not parse',
          () => rewriteSource({ migrationTs: 'export default [' }),
        ],
        [
          'ops.source.json is about another ops.json',
          () => rewriteSource({ migrationHash: 'f'.repeat(64) }),
        ],
      ])('because %s', async (_, prepare) => {
        addCopyStep();
        prepare();
        succeeded(await runMigrationCheck(ctx));
        succeeded(await runMigrationCheck(ctx, [dirName]));
        succeeded(await runMigrate(ctx));
      });

      it('because ops.source.json is damaged, which migration check reports', async () => {
        addCopyStep();
        writeFileSync(source(), '<<<<<<< HEAD');
        for (const args of [[], [dirName]]) {
          const checked = await runMigrationCheck(ctx, args);
          expect(checked.exitCode).toBe(4);
          expect(engineDiagnostics(checked).map(({ code }) => code)).toEqual([
            'MIGRATION.CHECK_OPS_SOURCE_UNREADABLE',
          ]);
        }
        succeeded(await runMigrate(ctx));
      });

      it('but not because ops.source.json has a field it does not know', async () => {
        addCopyStep();
        rewriteSource({ later: true });
        expect(errorOf(await runMigrate(ctx, ['--json']))).toBe('MIGRATION.OPS_OUT_OF_DATE');
        expect((await runMigrationCheck(ctx)).exitCode).toBe(4);
      });
    });

    it('is the operations that ops.json holds which migration show prints', async () => {
      addCopyStep();
      const shown = await runMigrationShow(ctx, [dirName]);
      succeeded(shown);
      expect(shown.stdout).not.toContain('UPDATE');
    });

    it('gets other advice inside an installed package, but not inside a linked one', async () => {
      addCopyStep();
      const labels = async () =>
        engineError(await runMigrate(ctx, ['--json']))?.nextActions.map(({ label }) => label);
      const migrations = join(ctx.testDir, 'migrations');
      const installed = join(ctx.testDir, 'node_modules/@acme/orders/migrations');
      const workspacePackage = join(ctx.testDir, 'packages/orders/migrations');
      const linkTo = (target: string) => {
        rmSync(migrations, { recursive: true });
        symlinkSync(target, migrations);
      };
      for (const copy of [installed, workspacePackage]) {
        mkdirSync(copy, { recursive: true });
        cpSync(migrations, copy, { recursive: true });
      }

      linkTo(workspacePackage);
      expect(await labels()).toHaveLength(3);
      linkTo(installed);
      expect(await labels()).toEqual([
        'This migration comes with an installed package. Install a version of the package whose ops.json is up to date, or report it to the author of the package',
      ]);
      expect(engineDiagnostics(await runMigrationCheck(ctx))[0]?.nextActions).toHaveLength(1);
    });
  });

  describe('a migration planned with placeholders', { timeout: timeouts.spinUpPpgDev }, () => {
    it('is refused once they are filled in, until it is run', async () => {
      const testDir = createTempDir();
      const dbPath = join(testDir, 'journey.db');
      const configPath = join(testDir, 'prisma.config.ts');
      writeFileSync(
        configPath,
        readFileSync(sqlitePslConfigFixture, 'utf-8').replace('{{DB_PATH}}', () => dbPath),
      );
      writeProjectManifest(testDir);
      const ctx: Journey = { testDir, configPath, outputDir: testDir, dbPath };
      const origin = await emitAndPlan(ctx, 'init', psl('name String'));
      succeeded(await runMigrate(ctx));
      query(ctx, `INSERT INTO "Person" ("name") VALUES ('Ada')`);
      const planned = await emitAndPlan(
        ctx,
        'plan',
        psl('name String', 'plan String'),
        '--from',
        origin,
        '--backfill',
        'Person.plan',
      );
      const migrationDir = join(appMigrationsDir(ctx), planned);
      const file = join(migrationDir, 'migration.ts');
      const before = databaseContent(ctx);
      succeeded(await runMigrationCheck(ctx));
      expect(errorOf(await runMigrate(ctx, ['--json']))).toBe('MIGRATION.UNFILLED_PLACEHOLDER');

      writeFileSync(
        file,
        readFileSync(file, 'utf-8')
          .replace(/^\s*(check|run): .*placeholder\(.*$/gm, '')
          .replace(/placeholder\([^)]*\)/g, "'free'"),
      );
      expect(readFileSync(file, 'utf-8')).not.toContain('placeholder(');
      expect(errorOf(await runMigrate(ctx, ['--json']))).toBe('MIGRATION.OPS_OUT_OF_DATE');
      expect(databaseContent(ctx)).toEqual(before);
      expect(existsSync(join(migrationDir, 'ops.source.json'))).toBe(true);
    });
  });
});
