/**
 * `db init` on a PostgreSQL database that conflicts with the contract. It keeps what the database has and says to change the contract. Each test follows the printed steps to the end, and the rows are as they were.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  parseJsonOutput,
  runContractEmit,
  runContractInfer,
  runDbInit,
  runDbSign,
  runMigrationPlan,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const userWith = (...fields: readonly string[]) =>
  `// use prisma-8\n\nmodel User {\n  id    Int    @id\n  email String\n${fields.map((field) => `  ${field}\n`).join('')}  @@map("user")\n}\n`;

const commandsOf = (run: EngineCommandResult) =>
  engineError(run)?.nextActions.map((action) =>
    action.kind === 'run-command' ? action.command : action.kind,
  );

/** The rule of the design page "Changing a database", on the texts of a real refusal: those of the runner and the planner, too. */
function expectNoAdviceToChangeTheDatabase(run: EngineCommandResult): void {
  const error = engineError(run);
  const texts = [error?.why, error?.nextActions, error?.meta?.['conflicts']];
  expect(JSON.stringify(texts)).not.toMatch(
    /db update|db migrate|migration (new|plan)|drop it|delete|remove the duplicates/i,
  );
}

function expectSuccess(run: EngineCommandResult, what: string): void {
  expect(run.exitCode, `${what}: ${run.stdout}\n${run.stderr}`).toBe(0);
}

withTempDir(({ createTempDir }) => {
  describe('db init on a database that conflicts with the contract', () => {
    const configured = useDevDatabase();
    const other = useDevDatabase();

    const setup = () => {
      const ctx = setupJourney({
        connectionString: configured.connectionString,
        createTempDir,
        contractMode: 'psl',
      });
      return { ctx, contractPath: join(ctx.testDir, 'contract.prisma') };
    };
    const emit = async (ctx: JourneyContext, path: string, source: string) => {
      writeFileSync(path, source);
      expectSuccess(await runContractEmit(ctx), 'contract emit');
    };

    it(
      'with --db, leads to db sign in that database when the contract then only describes it, and the next plan starts there',
      async () => {
        const { ctx, contractPath } = setup();
        const config = readFileSync(ctx.configPath, 'utf-8');
        expect(config).toContain("'./contract.prisma'");
        writeFileSync(ctx.configPath, config.replace("'./contract.prisma'", "'./*.prisma'"));
        await sql(
          other.connectionString,
          `CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL, age text);
           CREATE TABLE report (id int4 PRIMARY KEY);
           INSERT INTO "user" (id, email, age) VALUES (1, 'a', '42'), (2, 'b', 'unknown')`,
        );
        const rows = () => sql(other.connectionString, 'SELECT * FROM "user" ORDER BY id');
        const before = (await rows()).rows;
        const db = ['--db', other.connectionString];

        await emit(ctx, contractPath, userWith('age   Int?'));
        const refused = await runDbInit(ctx, [...db, '--json']);

        expect(engineError(refused)).toMatchObject({
          code: 'MIGRATION.PLANNING_FAILED',
          meta: { conflicts: [{ why: expect.stringContaining('has to match what the database') }] },
        });
        expect(commandsOf(refused)).toEqual([
          'edit-file',
          'prisma-test contract infer --output database-contract.psl --db <url>',
          'prisma-test contract emit',
          'prisma-test db sign --db <url>',
          'prisma-test db init --db <url>',
        ]);

        expectNoAdviceToChangeTheDatabase(refused);

        const inferred = await runContractInfer(ctx, ['--output', 'database-contract.psl', ...db]);
        expectSuccess(inferred, 'contract infer');
        expect(readFileSync(contractPath, 'utf-8'), 'the contract is kept').toBe(
          userWith('age   Int?'),
        );
        expect(readFileSync(join(ctx.testDir, 'database-contract.psl'), 'utf-8')).toMatch(
          /age +String\?/,
        );

        await emit(ctx, contractPath, userWith('age   Boolean?'));
        const different = await runDbSign(ctx, db);
        expect(different.exitCode, 'db sign refuses while a difference is left').toBe(2);

        await emit(ctx, contractPath, userWith('age   String?'));
        expectSuccess(await runDbSign(ctx, db), 'db sign');
        expect((await rows()).rows).toEqual(before);
        expect((await sql(other.connectionString, 'SELECT * FROM report')).rows).toEqual([]);

        await emit(ctx, contractPath, userWith('age   String?', 'name  String?'));
        const plan = await runMigrationPlan(ctx, ['--name', 'add-name', '--json']);
        expectSuccess(plan, 'migration plan');
        expect(parseJsonOutput(plan)).toMatchObject({
          operations: [{ label: expect.stringContaining('name') }],
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'at an index name that another table has taken, leads to db init',
      async () => {
        const { ctx, contractPath } = setup();
        await sql(
          configured.connectionString,
          `CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL);
           CREATE TABLE old_users (id int4 PRIMARY KEY, email text NOT NULL);
           CREATE INDEX email_idx ON old_users (email);
           INSERT INTO "user" (id, email) VALUES (1, 'a'), (2, 'a')`,
        );
        await emit(ctx, contractPath, userWith('@@index([email], map: "email_idx")'));

        const stopped = await runDbInit(ctx, ['--json']);

        expect(engineError(stopped)).toMatchObject({
          code: 'MIGRATION.PRECHECK_FAILED',
          nextActions: [
            { label: expect.stringContaining('such as an index of the same name') },
            {},
            { command: 'prisma-test contract emit' },
            { command: 'prisma-test db sign' },
            { command: 'prisma-test db init' },
          ],
        });
        expectNoAdviceToChangeTheDatabase(stopped);
        await emit(ctx, contractPath, userWith('@@index([email], map: "user_email_idx")'));
        expect((await runDbSign(ctx)).exitCode, 'db sign, although an index is new').toBe(2);
        expectSuccess(await runDbInit(ctx), 'db init');
        const indexes = await sql(
          configured.connectionString,
          `SELECT tablename, indexname FROM pg_indexes WHERE indexname LIKE '%email_idx' ORDER BY indexname`,
        );
        expect(indexes.rows).toEqual([
          { tablename: 'old_users', indexname: 'email_idx' },
          { tablename: 'user', indexname: 'user_email_idx' },
        ]);
        expect(
          (await sql(configured.connectionString, 'SELECT id, email FROM "user" ORDER BY id')).rows,
        ).toEqual([
          { id: 1, email: 'a' },
          { id: 2, email: 'a' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'gives only db verify once the application has signed the database',
      async () => {
        const { ctx, contractPath } = setup();
        await emit(ctx, contractPath, userWith());
        expectSuccess(await runDbInit(ctx), 'db init signs the database');
        await emit(ctx, contractPath, userWith().replace('email String', 'email Int'));

        const refused = await runDbInit(ctx, ['--json']);

        expect(commandsOf(refused)).toEqual(['prisma-test db verify']);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db init for a unique constraint that existing rows do not fit', () => {
    const db = useDevDatabase();

    it(
      'says to take it out of the contract or to resolve another cause, and keeps the rows',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        const contractPath = join(ctx.testDir, 'contract.prisma');
        await sql(
          db.connectionString,
          `CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL);
           INSERT INTO "user" (id, email) VALUES (1, 'a'), (2, 'a')`,
        );
        writeFileSync(contractPath, userWith('@@unique([email])'));
        expectSuccess(await runContractEmit(ctx), 'contract emit');

        const failed = await runDbInit(ctx, ['--json']);

        expect(engineError(failed)).toMatchObject({
          code: 'MIGRATION.EXECUTION_FAILED',
          nextActions: [
            {
              label: expect.stringContaining(
                'such as equal values where the contract allows each only once',
              ),
            },
            { label: expect.stringContaining('such as a missing privilege') },
            {},
            {},
            {},
            {},
          ],
        });
        expectNoAdviceToChangeTheDatabase(failed);
        expect(
          JSON.stringify(engineError(failed)?.nextActions),
          'the first db sign moves the db ref',
        ).not.toContain('--no-advance-ref');
        writeFileSync(contractPath, userWith());
        expectSuccess(await runContractEmit(ctx), 'contract emit without the constraint');
        expectSuccess(await runDbSign(ctx), 'db sign');
        expect((await sql(db.connectionString, 'SELECT * FROM "user" ORDER BY id')).rows).toEqual([
          { id: 1, email: 'a' },
          { id: 2, email: 'a' },
        ]);

        await sql(db.connectionString, "DELETE FROM prisma.signatures WHERE space = 'app'");
        writeFileSync(contractPath, userWith().replace('email String', 'email Int'));
        expectSuccess(await runContractEmit(ctx), 'contract emit with another type');
        const besideTheRef = await runDbInit(ctx, ['--json']);
        expect(
          JSON.stringify(engineError(besideTheRef)?.nextActions),
          'without a migration, but with a db ref',
        ).toContain('If this is not your development database, add --no-advance-ref');
      },
      timeouts.spinUpPpgDev,
    );
  });
});
