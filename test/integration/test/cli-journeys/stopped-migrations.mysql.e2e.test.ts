/**
 * A `db migrate` of several MySQL migrations fails after it has recorded the first. Fails when `MYSQL_URL` is not set; `docker compose up -d --wait mysql` starts the server.
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { queryMysqlDatabase, withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  mysqlPslConfigFixture,
  runContractEmit,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
  timeouts,
} from '../utils/journey-test-helpers';

const contract = (...fields: readonly string[]) => `// use prisma-8

model User {
  id Int @id @default(autoincrement())
${fields.map((field) => `  ${field}\n`).join('')}}
`;

const UNMET_CHECK = `rawSql({
  id: 'unmet',
  label: 'Never runs',
  operationClass: 'data',
  target: { id: 'mysql' },
  precheck: [{ description: 'never holds', sql: 'SELECT 0' }],
  execute: [{ description: 'nothing', sql: 'SELECT 1' }],
  postcheck: [{ description: 'never holds', sql: 'SELECT 0' }],
}),`;

withTempDir(({ createTempDir }) => {
  async function withProject(run: (ctx: JourneyContext, url: string) => Promise<void>) {
    await withMysqlDatabase(async ({ url }) => {
      const testDir = createTempDir();
      const configPath = join(testDir, 'prisma.config.ts');
      const config = readFileSync(mysqlPslConfigFixture, 'utf-8').replace('{{DB_URL}}', () => url);
      writeFileSync(configPath, config, 'utf-8');
      writeProjectManifest(testDir);
      await run({ testDir, configPath, outputDir: testDir }, url);
    });
  }

  async function plan(
    ctx: JourneyContext,
    name: string,
    source: string,
    args: readonly string[] = [],
  ): Promise<string> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), source, 'utf-8');
    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, `contract emit: ${emitted.stderr}`).toBe(0);
    const planned = await runMigrationPlan(ctx, ['--name', name, ...args]);
    expect(planned.exitCode, `plan ${name}: ${planned.stdout}\n${planned.stderr}`).toBe(0);
    return latestMigrationDirName(ctx);
  }

  const migrationDir = (ctx: JourneyContext, dirName: string) =>
    join(ctx.testDir, 'migrations/app', dirName);

  const dbRef = (ctx: JourneyContext): string =>
    JSON.parse(readFileSync(join(ctx.testDir, 'migrations/app/refs/db.json'), 'utf-8')).hash;

  const recordedMigrations = async (url: string) =>
    (
      await queryMysqlDatabase(
        url,
        "SELECT migration_name FROM prisma_ledger WHERE space = 'app' ORDER BY id",
      )
    ).map(({ migration_name }) => migration_name);

  describe('Journeys (MySQL): a db migrate of several migrations fails', () => {
    it(
      'moves the db ref to the contract that the database has reached, so that the next plan starts there',
      async () => {
        await withProject(async (ctx, url) => {
          const initial = await plan(ctx, 'initial', contract('email String'));
          expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
          await queryMysqlDatabase(url, "INSERT INTO User (email) VALUES ('same'), ('same')");

          const from = () => ['--from', latestMigrationToHash(ctx)];
          const nickname = 'nickname String?';
          const second = await plan(ctx, 'nickname', contract('email String', nickname), from());
          const reached = latestMigrationToHash(ctx);
          const failing = await plan(
            ctx,
            'unique',
            contract('email String @unique', nickname),
            from(),
          );

          const stopped = await runMigrate(ctx);

          expect(stopped.exitCode).not.toBe(0);
          expect(stripVTControlCharacters(stopped.stderr)).toContain(
            `so the next run starts at migration "${failing}"`,
          );
          expect(dbRef(ctx)).toBe(reached);

          rmSync(migrationDir(ctx, failing), { recursive: true });
          const again = await plan(ctx, 'note', contract('email String', nickname, 'note String?'));
          expect(
            JSON.parse(readFileSync(join(migrationDir(ctx, again), 'migration.json'), 'utf-8')),
          ).toMatchObject({ from: reached });
          const finished = await runMigrate(ctx);

          expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
          expect(await recordedMigrations(url)).toEqual([initial, second, again]);
          expect(await queryMysqlDatabase(url, 'SELECT email, nickname, note FROM User')).toEqual([
            { email: 'same', nickname: null, note: null },
            { email: 'same', nickname: null, note: null },
          ]);
          expect(dbRef(ctx)).toBe(latestMigrationToHash(ctx));
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'offers no db sign when a check fails in a first run that has recorded a migration',
      async () => {
        await withProject(async (ctx, url) => {
          const first = await plan(ctx, 'initial', contract('email String'));
          const second = await plan(ctx, 'nickname', contract('email String', 'nickname String?'), [
            '--from',
            latestMigrationToHash(ctx),
          ]);
          const dir = migrationDir(ctx, second);
          const source = readFileSync(join(dir, 'migration.ts'), 'utf-8');
          const end = source.lastIndexOf('];');
          const edited = `${source.slice(0, end)}${UNMET_CHECK}\n${source.slice(end)}`;
          writeFileSync(
            join(dir, 'migration.ts'),
            edited.replace(
              /import \{([^}]*?),?\s*\} from (['"][^'"]*\/migration['"])/,
              (_, names, module) => `import {${names}, rawSql } from ${module}`,
            ),
            'utf-8',
          );
          const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
          expect(emitted.exitCode, `migration.ts: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);

          const stopped = await runMigrate(ctx);

          const shown = stripVTControlCharacters(`${stopped.stdout}\n${stopped.stderr}`);
          expect(stopped.exitCode).not.toBe(0);
          expect(shown).toContain(
            `Migration "${first}" finished and is recorded, so the next run starts at migration "${second}".`,
          );
          expect(shown).not.toMatch(/prisma\S* db sign|no contract signature/);
          expect(await recordedMigrations(url)).toEqual([first]);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
