/**
 * `db init` on a PostgreSQL database that conflicts with the contract. It keeps what the database has and says to change the contract. Each test follows the printed steps to the end, and the rows are as they were.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  commandsOf,
  expectAnotherContractAdvice,
  expectNoAdviceToChangeTheDatabase,
  expectReadAndRunAgain,
  runStep,
} from '../utils/db-init-advice';
import {
  EMPTY_CONTRACT_HASH,
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  parseJsonOutput,
  runContractEmit,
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

function expectSuccess(run: EngineCommandResult, what: string): void {
  expect(run.exitCode, `${what}: ${run.stdout}\n${run.stderr}`).toBe(0);
}

withTempDir(({ createTempDir }) => {
  describe('db init on a database that conflicts with the contract', () => {
    const configured = useDevDatabase();
    const other = useDevDatabase();
    const third = useDevDatabase();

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
          'contract infer --output database-contract.psl --db <url>',
          'contract emit',
          'db sign --db <url>',
          'db init --advance-ref db --db <url>',
        ]);

        expectNoAdviceToChangeTheDatabase(refused);

        const [, infer = ''] = commandsOf(refused);
        const inferredPath = join(ctx.testDir, 'database-contract.psl');
        expectSuccess(await runStep(ctx, infer, other.connectionString), 'contract infer');
        writeFileSync(inferredPath, `${readFileSync(inferredPath, 'utf-8')}// kept\n`);
        const again = await runStep(ctx, infer, other.connectionString);
        expect(again.exitCode, 'contract infer over its file, with nobody to ask').not.toBe(0);
        expect(readFileSync(inferredPath, 'utf-8')).toContain('// kept');
        expect(readFileSync(contractPath, 'utf-8'), 'the contract is kept').toBe(
          userWith('age   Int?'),
        );
        expect(readFileSync(inferredPath, 'utf-8')).toMatch(/age +String\?/);

        await emit(ctx, contractPath, userWith('age   Boolean?'));
        const different = await runDbSign(ctx, db);
        expect(different.exitCode, 'db sign refuses while a difference is left').toBe(2);
        expect((await rows()).rows, 'and changes nothing').toEqual(before);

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
      'with --db, prints a db init after which the next plan starts at the signed contract',
      async () => {
        const { ctx, contractPath } = setup();
        const url = third.connectionString;
        await sql(url, 'CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL, age text)');
        await emit(ctx, contractPath, userWith('age   Int?'));
        const refused = await runDbInit(ctx, ['--db', url, '--json']);
        const withPost = `${userWith('age   String?')}\nmodel Post {\n  id Int @id\n  @@map("post")\n}\n`;

        await emit(ctx, contractPath, withPost);
        expectSuccess(await runStep(ctx, commandsOf(refused).at(-1) ?? '', url), 'db init');

        await emit(
          ctx,
          contractPath,
          withPost.replace('age   String?', 'age   String?\n  name  String?'),
        );
        const next = await runMigrationPlan(ctx, ['--name', 'add-name', '--json']);
        expectSuccess(next, 'migration plan');
        expect(parseJsonOutput(next)).toMatchObject({
          operations: [{ label: expect.stringContaining('name') }],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db init that stops for another reason than a conflict of the schema', () => {
    const duplicates = useDevDatabase();
    const privileges = useDevDatabase();
    const project = async (connectionString: string, source: string) => {
      const ctx = setupJourney({ connectionString, createTempDir, contractMode: 'psl' });
      const use = async (contract: string) => {
        writeFileSync(join(ctx.testDir, 'contract.prisma'), contract);
        expectSuccess(await runContractEmit(ctx), 'contract emit');
      };
      await use(source);
      return { ctx, use };
    };
    const users = (url: string) => sql(url, 'SELECT id, email FROM "user" ORDER BY id');
    const TWICE = [
      { id: 1, email: 'a' },
      { id: 2, email: 'a' },
    ];

    it(
      'at equal values under a unique constraint, succeeds without the constraint and keeps the rows',
      async () => {
        const url = duplicates.connectionString;
        await sql(
          url,
          `CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL);
           INSERT INTO "user" (id, email) VALUES (1, 'a'), (2, 'a')`,
        );
        const { ctx, use } = await project(url, userWith('@@unique([email])'));

        const failed = await runDbInit(ctx, ['--json']);

        expect(engineError(failed)?.code).toBe('MIGRATION.EXECUTION_FAILED');
        expectReadAndRunAgain(failed, true);
        expectNoAdviceToChangeTheDatabase(failed);
        await use(userWith());
        expectSuccess(await runStep(ctx, commandsOf(failed)[1] ?? ''), 'db init');
        expect((await users(url)).rows).toEqual(TWICE);

        await sql(url, `UPDATE prisma.signatures SET core_hash = '${EMPTY_CONTRACT_HASH}'`);
        await use(userWith().replace('email String', 'email Int'));
        const afterRollback = await runDbInit(ctx, ['--json']);
        expect(commandsOf(afterRollback)).toEqual([
          'edit-file',
          'contract infer --output database-contract.psl',
          'contract emit',
          'db sign',
          'db init',
        ]);
        expect(afterRollback.stdout, 'a project with a db ref').toContain(
          'If this is not your development database, add --no-advance-ref',
        );
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'at a missing privilege, succeeds once it is given',
      async () => {
        const url = privileges.connectionString;
        await sql(
          url,
          `CREATE FUNCTION no_privilege() RETURNS event_trigger LANGUAGE plpgsql AS $$
           BEGIN
             IF current_query() LIKE '%"user"%' THEN
               RAISE EXCEPTION 'permission denied for schema public' USING ERRCODE = '42501';
             END IF;
           END $$;
           CREATE EVENT TRIGGER no_privilege ON ddl_command_start EXECUTE FUNCTION no_privilege()`,
        );
        const { ctx } = await project(url, userWith());

        const failed = await runDbInit(ctx, ['--json']);

        expect(failed.stdout).toContain('permission denied for schema public');
        expectReadAndRunAgain(failed, true);
        expectNoAdviceToChangeTheDatabase(failed);
        await sql(url, 'DROP EVENT TRIGGER no_privilege');
        expectSuccess(await runStep(ctx, commandsOf(failed)[1] ?? ''), 'db init');
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db init on a database that the application has signed', () => {
    const db = useDevDatabase();

    it(
      'says what differs with this contract, and names db update or a migration for another one',
      async () => {
        const url = db.connectionString;
        const ctx = setupJourney({ connectionString: url, createTempDir, contractMode: 'psl' });
        const use = async (contract: string) => {
          writeFileSync(join(ctx.testDir, 'contract.prisma'), contract);
          expectSuccess(await runContractEmit(ctx), 'contract emit');
        };
        const unique = userWith('@@unique([email], map: "user_email_key")');
        await use(unique);
        expectSuccess(await runDbInit(ctx), 'db init signs the database');
        await sql(
          url,
          `ALTER TABLE "user" DROP CONSTRAINT user_email_key;
           INSERT INTO "user" (id, email) VALUES (1, 'a'), (2, 'a')`,
        );

        const failed = await runDbInit(ctx, ['--json']);
        expect(engineError(failed)?.code).toBe('MIGRATION.EXECUTION_FAILED');
        expectReadAndRunAgain(failed, false);

        await use(unique.replace('email String', 'email String\n  age   Int?'));
        const anotherFailed = await runDbInit(ctx, ['--json']);
        expect(engineError(anotherFailed)?.code).toBe('MIGRATION.EXECUTION_FAILED');
        expectAnotherContractAdvice(anotherFailed);

        await use(unique.replace('email String', 'email Int'));
        const anotherRefused = await runDbInit(ctx, ['--json']);
        expect(engineError(anotherRefused)?.code).toBe('MIGRATION.PLANNING_FAILED');
        expectAnotherContractAdvice(anotherRefused);

        await use(unique);
        await sql(url, 'ALTER TABLE "user" ALTER COLUMN email TYPE varchar(10)');
        const refused = await runDbInit(ctx, ['--json']);
        expect(engineError(refused)).toMatchObject({
          code: 'MIGRATION.PLANNING_FAILED',
          meta: { conflicts: [{ why: expect.not.stringContaining('contract source') }] },
        });
        expect(commandsOf(refused)).toEqual(['db verify']);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
