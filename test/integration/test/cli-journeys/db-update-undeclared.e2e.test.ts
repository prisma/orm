/**
 * `db update` on a PostgreSQL and a SQLite database with a table no contract declares: it says how
 * to keep the table before it says how to delete it, and each way works.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runDbVerify,
  setupJourney,
  sql,
  sqlitePslConfigFixture,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';
import { expectPassed, refusedDropAdvice, runPrinted } from '../utils/undeclared-storage-advice';

const model = (name: string, table: string, attributes = '') =>
  `\nmodel ${name} {\n  id Int @id\n  @@map("${table}")\n${attributes}}\n`;
const USER = model('User', 'user');
const POST = model('Post', 'post');
const AUDIT_LOG = [
  'CREATE TABLE audit_log (id INTEGER PRIMARY KEY, what TEXT NOT NULL UNIQUE)',
  "INSERT INTO audit_log VALUES (1, 'login')",
];

async function useModels(ctx: JourneyContext, ...models: readonly string[]): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), `// use prisma-8\n${models.join('')}`);
  expectPassed(await runContractEmit(ctx), 'contract emit');
}

async function expectMigrationKeepsAuditLog(
  ctx: JourneyContext,
  name: string,
  query: (text: string) => Promise<unknown>,
): Promise<void> {
  await useModels(ctx, USER);
  expectPassed(await runDbInit(ctx, []), 'db init');
  await useModels(ctx, USER, POST);

  const { keep } = await refusedDropAdvice(ctx, [name]);
  expect(await runPrinted(ctx, keep)).toEqual(['migration plan', 'db migrate']);

  expect(await query('SELECT * FROM audit_log')).toEqual([{ id: 1, what: 'login' }]);
  expect(await query('SELECT * FROM post')).toEqual([]);
  expectPassed(await runDbVerify(ctx, []), 'db verify');
}

withTempDir(({ createTempDir }) => {
  describe('PostgreSQL: db update beside a table no contract declares', () => {
    const migration = useDevDatabase();
    const external = useDevDatabase();

    const setup = async (connectionString: string) => {
      for (const statement of AUDIT_LOG) await sql(connectionString, statement);
      return setupJourney({ connectionString, createTempDir, contractMode: 'psl' });
    };

    it(
      'prints the migration that keeps the table',
      async () => {
        const { connectionString } = migration;
        await expectMigrationKeepsAuditLog(
          await setup(connectionString),
          'public.audit_log',
          async (text) => (await sql(connectionString, text)).rows,
        );
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'keeps the table when the contract declares it as external',
      async () => {
        const { connectionString } = external;
        const ctx = await setup(connectionString);
        await useModels(ctx, USER);
        expectPassed(await runDbInit(ctx, []), 'db init');
        await useModels(ctx, USER, POST, model('AuditLog', 'audit_log', '  @@control(external)\n'));

        expectPassed(await runDbUpdate(ctx, ['--no-interactive']), 'db update');

        expect((await sql(connectionString, 'SELECT * FROM audit_log')).rows).toEqual([
          { id: 1, what: 'login' },
        ]);
        expectPassed(await runDbVerify(ctx, []), 'db verify');
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('SQLite: db update beside a table no contract declares', () => {
    it(
      'prints the migration that keeps the table',
      async () => {
        const testDir = createTempDir();
        const dbPath = join(testDir, 'journey.db');
        const configPath = join(testDir, 'prisma.config.ts');
        const config = readFileSync(sqlitePslConfigFixture, 'utf-8');
        writeFileSync(
          configPath,
          config.replace('{{DB_PATH}}', () => dbPath),
        );
        writeProjectManifest(testDir);
        const query = async (text: string) => {
          const db = new DatabaseSync(dbPath);
          try {
            return db.prepare(text).all();
          } finally {
            db.close();
          }
        };
        for (const statement of AUDIT_LOG) await query(statement);

        await expectMigrationKeepsAuditLog(
          { testDir, configPath, outputDir: testDir },
          'audit_log',
          query,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });
});
