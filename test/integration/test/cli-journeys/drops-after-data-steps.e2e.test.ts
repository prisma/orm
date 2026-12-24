/**
 * What a plan drops stays until the step the user fills in has run, on a real Postgres with rows.
 *
 * A backfill reads a dropped column, and a dropped table of a removed namespace that references a
 * unique constraint the same plan drops. A conversion runs while a dropped table still references
 * the converted column, and before its old enum type goes. A dropped table whose primary key name a
 * new table takes still goes first, and the plan says its rows are gone by then. After each journey
 * a further plan has nothing to do and `db verify --schema-only` is clean.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const RAW_LANE_CLIENT = `import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';

const db = postgres({ contract: contractFromJson<End>(endContract) });

`;

async function emit(ctx: JourneyContext, psl: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), `// use prisma-8\n\n${psl}`, 'utf-8');
  const emitted = await runContractEmit(ctx);
  expect(emitted.exitCode, `emit: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
}

async function migrated(ctx: JourneyContext, psl: string): Promise<void> {
  await emit(ctx, psl);
  const initial = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
  expect(initial.exitCode, `plan initial: ${initial.stderr}`).toBe(0);
  const applied = await runMigrate(ctx);
  expect(applied.exitCode, `apply initial: ${applied.stderr}`).toBe(0);
}

function scaffoldPath(ctx: JourneyContext): string {
  return join(ctx.testDir, 'migrations', 'app', latestMigrationDirName(ctx), 'migration.ts');
}

/** Plans the change from the last migration and returns what the command printed. */
async function plan(
  ctx: JourneyContext,
  psl: string,
  statements: readonly string[],
): Promise<string> {
  await emit(ctx, psl);
  const planned = await runMigrationPlan(ctx, [
    '--name',
    'change',
    '--from',
    latestMigrationDirName(ctx),
    ...statements,
  ]);
  expect(planned.exitCode, `plan: ${planned.stdout}\n${planned.stderr}`).toBe(0);
  return `${planned.stdout}${planned.stderr}`.replace(/\s+/g, ' ');
}

/** Fills a backfill's slots with raw queries: the builder cannot name what the end contract lacks. */
function fillBackfill(ctx: JourneyContext, field: string, check: string, run: string): void {
  const scaffold = readFileSync(scaffoldPath(ctx), 'utf-8');
  const filled = scaffold
    .replace(/^(?=(?:export default )?class )/m, RAW_LANE_CLIENT)
    .replace(
      new RegExp(`placeholder\\((['"])${field}:check\\1\\)`),
      () => `db.raw.sql\`${check}\`.returnsRow({ id: 'pg/int4@1' })`,
    )
    .replace(
      new RegExp(`placeholder\\((['"])${field}:run\\1\\)`),
      () => `db.raw.sql\`${run}\`.affectedCount()`,
    );
  expect(filled).not.toContain('placeholder(');
  writeFileSync(scaffoldPath(ctx), filled);
}

async function applyAndSettle(ctx: JourneyContext): Promise<void> {
  const emitted = await selfEmitMigration(ctx, [
    '--dir',
    join('migrations', 'app', latestMigrationDirName(ctx)),
    '--config',
    ctx.configPath,
  ]);
  expect(emitted.exitCode, `self-emit: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
  const applied = await runMigrate(ctx);
  expect(applied.exitCode, `apply: ${applied.stdout}\n${applied.stderr}`).toBe(0);
  const again = await runMigrationPlan(ctx, ['--from', latestMigrationDirName(ctx), '--json']);
  expect(again.exitCode, `plan again: ${again.stderr}`).toBe(0);
  expect(parseJsonOutput<{ noOp: boolean }>(again).noOp).toBe(true);
  const verify = await runDbVerify(ctx, ['--schema-only']);
  expect(verify.exitCode, `db verify: ${verify.stdout}\n${verify.stderr}`).toBe(0);
}

withTempDir(({ createTempDir }) => {
  const journey = (connectionString: string) =>
    setupJourney({ connectionString, createTempDir, contractMode: 'psl' });

  describe('Postgres: a backfill that reads a dropped column', () => {
    const db = useDevDatabase();

    it(
      'copies the old values before the column goes',
      async () => {
        const ctx = journey(db.connectionString);
        await migrated(ctx, 'model Room {\n  id   Int @id\n  size Int\n  @@map("room")\n}\n');
        await sql(db.connectionString, 'INSERT INTO "room" (id, size) VALUES (1, 10), (2, 20)');

        const printed = await plan(
          ctx,
          'model Room {\n  id    Int @id\n  width Int\n  @@map("room")\n}\n',
          ['--delete', 'Room.size', '--backfill', 'Room.width'],
        );
        expect(printed).toContain(
          'This plan drops column "size" of "room" after the step you fill in.',
        );

        fillBackfill(
          ctx,
          'Room.width',
          'SELECT id FROM "room" WHERE "width" IS NULL LIMIT 1',
          'UPDATE "room" SET "width" = "size" WHERE "width" IS NULL',
        );
        await applyAndSettle(ctx);
        const rows = await sql(db.connectionString, 'SELECT * FROM "room" ORDER BY id');
        expect(rows.rows).toEqual([
          { id: 1, width: 10 },
          { id: 2, width: 20 },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Postgres: a backfill that reads a dropped table and enum column', () => {
    const db = useDevDatabase();

    it(
      'keeps the table, its namespace and the enum type until the backfill has run',
      async () => {
        const ctx = journey(db.connectionString);
        await migrated(
          ctx,
          `native_enum Status {
  active = "active"
  closed = "closed"
}

model User {
  id     Int             @id
  code   String          @unique
  status pg.enum(Status)
  notes  billing.Note[]
  @@map("user")
}

namespace billing {
  model Note {
    id       Int    @id
    text     String
    userCode String
    user     User   @relation(fields: [userCode], references: [code])
    @@map("note")
  }
}
`,
        );
        await sql(
          db.connectionString,
          `INSERT INTO "user" (id, code, status) VALUES (1, 'a', 'active'), (2, 'b', 'closed')`,
        );
        await sql(
          db.connectionString,
          `INSERT INTO "billing"."note" (id, text, "userCode") VALUES (1, 'first', 'a'), (2, 'second', 'b')`,
        );

        await plan(
          ctx,
          'model User {\n  id      Int    @id\n  code    String\n  summary String\n  @@map("user")\n}\n',
          ['--delete', 'public.User.status', '--delete', 'billing', '--backfill', 'User.summary'],
        );
        fillBackfill(
          ctx,
          'User.summary',
          'SELECT id FROM "user" WHERE "summary" IS NULL LIMIT 1',
          `UPDATE "user" SET "summary" = "user"."status"::text || ' ' || n."text" FROM "billing"."note" n WHERE n."userCode" = "user"."code"`,
        );
        await applyAndSettle(ctx);
        const rows = await sql(db.connectionString, 'SELECT * FROM "user" ORDER BY id');
        expect(rows.rows).toEqual([
          { id: 1, code: 'a', summary: 'active first' },
          { id: 2, code: 'b', summary: 'closed second' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Postgres: conversions in a plan that drops what depends on the old types', () => {
    const db = useDevDatabase();

    it(
      'converts a column a dropped table references, and one whose enum type goes',
      async () => {
        const ctx = journey(db.connectionString);
        await migrated(
          ctx,
          `native_enum Status {
  active = "active"
  closed = "closed"
}

model User {
  id     String          @id
  status pg.enum(Status)
  notes  Note[]
  @@map("user")
}

model Note {
  id     Int    @id
  userId String
  user   User   @relation(fields: [userId], references: [id])
  @@map("note")
}
`,
        );
        await sql(db.connectionString, `INSERT INTO "user" (id, status) VALUES ('7', 'active')`);
        await sql(db.connectionString, `INSERT INTO "note" (id, "userId") VALUES (1, '7')`);

        await plan(
          ctx,
          'model User {\n  id     Int    @id\n  status String\n  @@map("user")\n}\n',
          ['--delete', 'Note', '--convert', 'User.id', '--convert', 'User.status'],
        );
        const scaffold = readFileSync(scaffoldPath(ctx), 'utf-8');
        writeFileSync(
          scaffoldPath(ctx),
          scaffold
            .replace(/placeholder\((['"])User\.id:convert\1\)/, `'"id"::integer'`)
            .replace(/placeholder\((['"])User\.status:convert\1\)/, `'"status"::text'`),
        );
        await applyAndSettle(ctx);
        const rows = await sql(db.connectionString, 'SELECT * FROM "user"');
        expect(rows.rows).toEqual([{ id: 7, status: 'active' }]);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Postgres: a new table that takes a name of a dropped one', () => {
    const db = useDevDatabase();

    it(
      'drops the old table first, says so, and applies',
      async () => {
        const ctx = journey(db.connectionString);
        const user = (fields: string) =>
          `model User {\n  id Int @id\n${fields}  @@map("user")\n}\n\n`;
        const table = (name: string) =>
          `model ${name} {\n  id Int @id(map: "entry_pkey")\n  @@map("${name.toLowerCase()}")\n}\n`;
        await migrated(ctx, `${user('')}${table('Entry')}`);
        await sql(db.connectionString, 'INSERT INTO "user" (id) VALUES (1)');

        const printed = await plan(ctx, `${user('  name String\n')}${table('Item')}`, [
          '--delete',
          'Entry',
          '--backfill',
          'User.name',
        ]);
        expect(printed).toContain(
          'This plan drops table "entry" before the step you fill in, so the step cannot read it.',
        );

        fillBackfill(
          ctx,
          'User.name',
          'SELECT id FROM "user" WHERE "name" IS NULL LIMIT 1',
          `UPDATE "user" SET "name" = 'x' WHERE "name" IS NULL`,
        );
        await applyAndSettle(ctx);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
