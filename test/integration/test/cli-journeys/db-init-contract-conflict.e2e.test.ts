/**
 * `db init` on a database whose table conflicts with the contract (Postgres). It refuses and says to
 * change the contract to match the database. Followed as printed, `db init` then succeeds and the
 * rows are as they were. The contract source is a pattern of `.prisma` files, which must not take in
 * the file the printed `contract infer` writes.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineError,
  runContractEmit,
  runContractInfer,
  runDbInit,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const contractWithAge = (type: string) => `// use prisma-8

model User {
  id    Int    @id
  email String
  age   ${type}?
  @@map("user")
}
`;

withTempDir(({ createTempDir }) => {
  describe('db init on a table with a column of another type', () => {
    const db = useDevDatabase();

    it(
      'refuses, says to change the contract, and then succeeds with the rows untouched',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        const config = readFileSync(ctx.configPath, 'utf-8');
        expect(config).toContain("'./contract.prisma'");
        writeFileSync(ctx.configPath, config.replace("'./contract.prisma'", "'./*.prisma'"));
        const contractPath = join(ctx.testDir, 'contract.prisma');
        const readRows = async () =>
          (await sql(db.connectionString, 'SELECT id, email, age FROM "user" ORDER BY id')).rows;
        await sql(
          db.connectionString,
          `CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL, age text);
           INSERT INTO "user" (id, email, age) VALUES (1, 'a', '42'), (2, 'b', 'unknown')`,
        );
        const rows = await readRows();

        writeFileSync(contractPath, contractWithAge('Int'));
        expect((await runContractEmit(ctx)).exitCode, 'emit the conflicting contract').toBe(0);
        const refused = await runDbInit(ctx, ['--json']);
        expect(refused.exitCode, 'db init refuses').toBe(2);
        expect(engineError(refused)).toMatchObject({
          code: 'MIGRATION.PLANNING_FAILED',
          why: expect.stringContaining('age'),
          nextActions: [
            {
              kind: 'edit-file',
              label:
                '`db init` only adds what the database lacks. Change the contract source to match what the database has or allows, wherever the two conflict, such as in the type of a column or the name of an index',
            },
            {
              kind: 'run-command',
              command: 'prisma-test contract infer --output database-contract.psl',
            },
            {
              kind: 'run-command',
              label: 'Once the contract source matches the database, emit the contract',
              command: 'prisma-test contract emit',
            },
            {
              kind: 'run-command',
              label: 'Once the changed contract is emitted, run `db init` again',
              command: 'prisma-test db init',
            },
          ],
        });
        expect(
          existsSync(join(ctx.testDir, 'database-contract.psl')),
          'db init writes no file',
        ).toBe(false);

        const inferred = await runContractInfer(ctx, ['--output', 'database-contract.psl']);
        expect(inferred.exitCode, `contract infer: ${inferred.stderr}`).toBe(0);
        expect(readFileSync(contractPath, 'utf-8'), 'the contract is kept').toBe(
          contractWithAge('Int'),
        );
        expect(readFileSync(join(ctx.testDir, 'database-contract.psl'), 'utf-8')).toMatch(
          /age +String\?/,
        );

        writeFileSync(contractPath, contractWithAge('String'));
        const emitted = await runContractEmit(ctx);
        expect(emitted.exitCode, `emit beside the inferred file: ${emitted.stderr}`).toBe(0);
        const initialized = await runDbInit(ctx);
        expect(initialized.exitCode, `db init: ${initialized.stderr}`).toBe(0);
        expect(await readRows()).toEqual(rows);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db init for an index whose name another table has taken', () => {
    const db = useDevDatabase();

    it(
      'stops at the check, says to give the index another name, and then succeeds',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        const contractWithIndex = (name: string) => `// use prisma-8

model User {
  id    Int    @id
  email String
  @@index([email], map: "${name}")
  @@map("user")
}
`;
        await sql(
          db.connectionString,
          `CREATE TABLE "user" (id int4 PRIMARY KEY, email text NOT NULL);
           CREATE TABLE old_users (id int4 PRIMARY KEY, email text NOT NULL);
           CREATE INDEX email_idx ON old_users (email);
           INSERT INTO old_users (id, email) VALUES (1, 'a')`,
        );
        const contractPath = join(ctx.testDir, 'contract.prisma');

        writeFileSync(contractPath, contractWithIndex('email_idx'));
        expect((await runContractEmit(ctx)).exitCode).toBe(0);
        const stopped = await runDbInit(ctx, ['--json']);
        expect(stopped.exitCode).toBe(2);
        expect(engineError(stopped)).toMatchObject({
          code: 'MIGRATION.PRECHECK_FAILED',
          nextActions: [
            {
              kind: 'edit-file',
              label:
                'The database already has something that a change for this contract would collide with, such as an index of the same name. Change the contract source so that nothing collides, such as by giving the index or the collection another name',
            },
            { command: 'prisma-test contract infer --output database-contract.psl' },
            {
              kind: 'run-command',
              label: 'Once the contract source matches the database, emit the contract',
              command: 'prisma-test contract emit',
            },
            {
              kind: 'run-command',
              label: 'Once the changed contract is emitted, run `db init` again',
              command: 'prisma-test db init',
            },
          ],
        });

        writeFileSync(contractPath, contractWithIndex('user_email_idx'));
        expect((await runContractEmit(ctx)).exitCode).toBe(0);
        const initialized = await runDbInit(ctx);
        expect(initialized.exitCode, `db init: ${initialized.stderr}`).toBe(0);
        const indexes = await sql(
          db.connectionString,
          `SELECT tablename, indexname FROM pg_indexes WHERE indexname LIKE '%email_idx' ORDER BY indexname`,
        );
        expect(indexes.rows).toEqual([
          { tablename: 'old_users', indexname: 'email_idx' },
          { tablename: 'user', indexname: 'user_email_idx' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
