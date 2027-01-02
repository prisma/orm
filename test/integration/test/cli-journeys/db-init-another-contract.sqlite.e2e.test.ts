/**
 * `db init` on a SQLite database that is signed with another contract: it goes on and warns, in a
 * dry run and in a run, because the data of a renamed table or column stays under the old name.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineDiagnosticCodes,
  type JourneyContext,
  parseJsonOutput,
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runMigrate,
  runMigrationPlan,
  sqlitePslConfigFixture,
  timeouts,
} from '../utils/journey-test-helpers';

interface Project extends JourneyContext {
  readonly dbPath: string;
}

const user = (field: string, table = 'user') => `// use prisma-8

model User {
  id   Int     @id
  ${field}
  @@map("${table}")
}
`;

const NAME = 'name String?';

function setup(createTempDir: () => string): Project {
  const testDir = createTempDir();
  const dbPath = join(testDir, 'journey.db');
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(sqlitePslConfigFixture, 'utf-8').replace('{{DB_PATH}}', () => dbPath);
  writeFileSync(configPath, config, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir, dbPath };
}

function passed(result: EngineCommandResult, label: string): EngineCommandResult {
  expect(result.exitCode, `${label}: ${result.stdout}\n${result.stderr}`).toBe(0);
  return result;
}

async function useSchema(ctx: Project, schema: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), schema, 'utf-8');
  passed(await runContractEmit(ctx), 'contract emit');
}

function query(ctx: Project, sql: string): unknown {
  const db = new DatabaseSync(ctx.dbPath);
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

/** A database that `db init` has signed with `schema`, with one user in it. */
async function initialized(ctx: Project, schema: string): Promise<void> {
  await useSchema(ctx, schema);
  const first = passed(await runDbInit(ctx, ['--json']), 'first db init');
  expect(engineDiagnosticCodes(first)).toEqual([]);
  query(ctx, `INSERT INTO "user" (id, name) VALUES (1, 'Ada')`);
}

const labels = (result: EngineCommandResult) =>
  parseJsonOutput<{ readonly operations: readonly { readonly label: string }[] }>(
    result,
  ).operations.map(({ label }) => label);

const migrations = (result: EngineCommandResult) =>
  parseJsonOutput<{ readonly migrations: readonly { readonly dirName: string }[] }>(
    result,
  ).migrations.map(({ dirName }) => dirName);

withTempDir(({ createTempDir }) => {
  describe('SQLite: db init on a database signed with another contract', () => {
    it.each([
      {
        renamed: 'table',
        next: user(NAME, 'people'),
        added: 'Create table people',
        left: 'SELECT (SELECT count(*) FROM "people") AS "new", (SELECT name FROM "user") AS "old"',
        empty: 0,
        drop: '--delete user',
      },
      {
        renamed: 'optional column',
        next: user('name String? @map("full_name")'),
        added: 'Add column full_name on user',
        left: 'SELECT full_name AS "new", name AS "old" FROM "user"',
        empty: null,
        drop: '--delete user.name',
      },
    ])(
      'warns that the data of a renamed $renamed stays under the old name',
      async ({ next, added, left, empty, drop }) => {
        const ctx = setup(createTempDir);
        await initialized(ctx, user(NAME));
        await useSchema(ctx, next);

        const dryRun = passed(await runDbInit(ctx, ['--dry-run', '--json']), 'dry run');
        expect(labels(dryRun)).toEqual([added]);
        expect(engineDiagnosticCodes(dryRun)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
        expect(dryRun.stdout).not.toContain('run-command');

        const run = passed(await runDbInit(ctx, ['--json']), 'db init');
        expect(labels(run)).toEqual([added]);
        expect(engineDiagnosticCodes(run)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
        expect(query(ctx, left)).toEqual([{ new: empty, old: 'Ada' }]);

        const update = await runDbUpdate(ctx, ['--no-interactive']);
        expect(update.stderr).toContain(drop);

        const again = passed(await runDbInit(ctx, ['--json']), 'the same contract again');
        expect(engineDiagnosticCodes(again)).toEqual([]);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'lets db sign undo the signature of an older contract, so that db migrate repeats nothing',
      async () => {
        const ctx = setup(createTempDir);
        const older = user(NAME);
        const newer = user(`${NAME}\n  age Int?`);
        for (const [name, schema] of [
          ['older', older],
          ['newer', newer],
        ] as const) {
          await useSchema(ctx, schema);
          passed(await runMigrationPlan(ctx, ['--name', name]), `migration plan ${name}`);
          passed(await runMigrate(ctx), `db migrate ${name}`);
        }

        await useSchema(ctx, older);
        const run = passed(await runDbInit(ctx, ['--json']), 'db init of the older version');
        expect(labels(run)).toEqual([]);
        expect(engineDiagnosticCodes(run)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);

        await useSchema(ctx, newer);
        const repeated = passed(
          await runMigrate(ctx, ['--dry-run', '--json']),
          'dry run of migrate',
        );
        expect(migrations(repeated)).toEqual([expect.stringMatching(/_newer$/)]);
        passed(await runDbSign(ctx), 'db sign');
        const last = passed(await runMigrate(ctx, ['--json']), 'db migrate after db sign');
        expect(migrations(last)).toEqual([]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
