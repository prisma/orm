/**
 * `db init` on a SQLite database that is signed with another contract: it goes on and warns, in a
 * dry run and in a run, because the data of a renamed table or column stays under the old name.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import { commandsOf, expectNoAdviceToChangeTheDatabase, runStep } from '../utils/db-init-advice';
import {
  type EngineCommandResult,
  engineDiagnosticCodes,
  engineError,
  type JourneyContext,
  parseJsonOutput,
  runContractEmit,
  runDbInit,
  runDbSign,
  runMigrate,
  runMigrationPlan,
  sqlitePslConfigFixture,
  timeouts,
} from '../utils/journey-test-helpers';
import { refusedDropAdvice } from '../utils/undeclared-storage-advice';

interface Project extends JourneyContext {
  readonly dbPath: string;
}

const userSchema = (field: string, table = 'user') => `// use prisma-8

model User {
  id   Int     @id
  ${field}
  @@map("${table}")
}
`;

const NAME_FIELD = 'name String?';

function setup(createTempDir: () => string): Project {
  const testDir = createTempDir();
  const dbPath = join(testDir, 'journey.db');
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(sqlitePslConfigFixture, 'utf-8').replace('{{DB_PATH}}', () => dbPath);
  writeFileSync(configPath, config, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir, dbPath };
}

function expectPassed(result: EngineCommandResult, label: string): EngineCommandResult {
  expect(result.exitCode, `${label}: ${result.stdout}\n${result.stderr}`).toBe(0);
  return result;
}

async function useSchema(ctx: Project, schema: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), schema, 'utf-8');
  expectPassed(await runContractEmit(ctx), 'contract emit');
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
async function initWithOneUser(ctx: Project, schema: string): Promise<void> {
  await useSchema(ctx, schema);
  const first = expectPassed(await runDbInit(ctx, ['--json']), 'first db init');
  expect(engineDiagnosticCodes(first)).toEqual([]);
  query(ctx, `INSERT INTO "user" (id, name) VALUES (1, 'Ada')`);
}

const operationLabels = (result: EngineCommandResult) =>
  parseJsonOutput<{ readonly operations: readonly { readonly label: string }[] }>(
    result,
  ).operations.map(({ label }) => label);

const migrationDirNames = (result: EngineCommandResult) =>
  parseJsonOutput<{ readonly migrations: readonly { readonly dirName: string }[] }>(
    result,
  ).migrations.map(({ dirName }) => dirName);

withTempDir(({ createTempDir }) => {
  describe('SQLite: db init on a database signed with another contract', () => {
    it.each([
      {
        renamed: 'table',
        next: userSchema(NAME_FIELD, 'people'),
        added: 'Create table people',
        left: 'SELECT (SELECT count(*) FROM "people") AS "new", (SELECT name FROM "user") AS "old"',
        empty: 0,
        drop: 'user',
      },
      {
        renamed: 'optional column',
        next: userSchema('name String? @map("full_name")'),
        added: 'Add column full_name on user',
        left: 'SELECT full_name AS "new", name AS "old" FROM "user"',
        empty: null,
        drop: 'user.name',
      },
    ])(
      'warns that the data of a renamed $renamed stays under the old name',
      async ({ next, added, left, empty, drop }) => {
        const ctx = setup(createTempDir);
        await initWithOneUser(ctx, userSchema(NAME_FIELD));
        await useSchema(ctx, next);

        const dryRun = expectPassed(await runDbInit(ctx, ['--dry-run', '--json']), 'dry run');
        expect(operationLabels(dryRun)).toEqual([added]);
        expect(engineDiagnosticCodes(dryRun)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
        expect(dryRun.stdout).not.toContain('run-command');

        const run = expectPassed(await runDbInit(ctx, ['--json']), 'db init');
        expect(operationLabels(run)).toEqual([added]);
        expect(engineDiagnosticCodes(run)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
        expect(query(ctx, left)).toEqual([{ new: empty, old: 'Ada' }]);

        await refusedDropAdvice(ctx, [drop]);

        const again = expectPassed(await runDbInit(ctx, ['--json']), 'the same contract again');
        expect(engineDiagnosticCodes(again)).toEqual([]);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'lets db sign undo the signature of an older contract, so that db migrate repeats nothing',
      async () => {
        const ctx = setup(createTempDir);
        const older = userSchema(NAME_FIELD);
        const newer = userSchema(`${NAME_FIELD}\n  age Int?`);
        for (const [name, schema] of [
          ['older', older],
          ['newer', newer],
        ] as const) {
          await useSchema(ctx, schema);
          expectPassed(await runMigrationPlan(ctx, ['--name', name]), `migration plan ${name}`);
          expectPassed(await runMigrate(ctx), `db migrate ${name}`);
        }

        await useSchema(ctx, older);
        const run = expectPassed(await runDbInit(ctx, ['--json']), 'db init of the older version');
        expect(operationLabels(run)).toEqual([]);
        expect(engineDiagnosticCodes(run)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);

        await useSchema(ctx, newer);
        const repeated = expectPassed(
          await runMigrate(ctx, ['--dry-run', '--json']),
          'dry run of migrate',
        );
        expect(migrationDirNames(repeated)).toEqual([expect.stringMatching(/_newer$/)]);
        expectPassed(await runDbSign(ctx), 'db sign');
        const last = expectPassed(await runMigrate(ctx, ['--json']), 'db migrate after db sign');
        expect(migrationDirNames(last)).toEqual([]);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'on a conflict of the first contract, leads to db sign, also if contract infer cannot help',
      async () => {
        const ctx = setup(createTempDir);
        query(ctx, 'CREATE TABLE "user" (id INTEGER NOT NULL PRIMARY KEY, name INTEGER)');
        await useSchema(ctx, userSchema(NAME_FIELD));

        const refused = await runDbInit(ctx, ['--json']);
        const [edit, infer = '', emit, sign = ''] = commandsOf(refused);
        expect([edit, emit, sign], refused.stdout).toEqual([
          'edit-file',
          'contract emit',
          'db sign',
        ]);
        expectNoAdviceToChangeTheDatabase(refused);

        const inferred = await runStep(ctx, `${infer} --json`);
        expect(engineError(inferred)?.code).toBe('CONTRACT.INFER_UNSUPPORTED');
        expect(existsSync(join(ctx.testDir, 'database-contract.psl'))).toBe(false);

        await useSchema(ctx, userSchema('name Int?'));
        expectPassed(await runStep(ctx, sign), 'db sign');
      },
      timeouts.spinUpPpgDev,
    );
  });
});
