/**
 * Where a plan with a `--backfill` drops columns and tables, on Postgres with rows.
 *
 * A backfill reads a dropped column, and a dropped table of a removed namespace beside an enum column
 * whose type goes. A plan in which another step needs a drop first (a new table that takes a dropped
 * key's name, a dropped table that references a dropped unique index) keeps the drops first, says the
 * backfill cannot read what is dropped, and applies. A backfill of a variant's or a value object's
 * field takes one constant, so it moves nothing and prints no warning. After each journey a further
 * plan has nothing to do and `db verify --schema-only` is clean.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineDiagnostics,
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

/** Plans the change from the last migration and returns the warnings about its drops. */
async function plan(ctx: JourneyContext, psl: string, statements: readonly string[]) {
  await emit(ctx, psl);
  const planned = await runMigrationPlan(ctx, [
    '--name',
    'change',
    '--from',
    latestMigrationDirName(ctx),
    ...statements,
    '--json',
  ]);
  expect(planned.exitCode, `plan: ${planned.stdout}\n${planned.stderr}`).toBe(0);
  return engineDiagnostics(planned).filter(({ code }) => code.startsWith('MIGRATION.DROP_'));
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

        const warnings = await plan(
          ctx,
          'model Room {\n  id    Int @id\n  width Int\n  @@map("room")\n}\n',
          ['--delete', 'Room.size', '--backfill', 'Room.width'],
        );
        expect(warnings).toEqual([
          {
            code: 'MIGRATION.DROP_AFTER_BACKFILL',
            severity: 'warn',
            summary:
              'If the new values come from column "size" of "room", prefer two migrations: this plan drops it right after the backfill.',
            why: expect.stringContaining('only raw SQL can read it'),
            nextActions: [],
            meta: {},
          },
        ]);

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

        const warnings = await plan(
          ctx,
          'model User {\n  id      Int    @id\n  code    String @unique\n  summary String\n  @@map("user")\n}\n',
          ['--delete', 'public.User.status', '--delete', 'billing', '--backfill', 'User.summary'],
        );
        expect(warnings.map(({ summary }) => summary)).toEqual([
          'If the new values come from table "billing"."note" or column "status" of "user", prefer two migrations: this plan drops them right after the backfill.',
        ]);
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

  describe('Postgres: a backfill beside a drop another step needs first', () => {
    const named = useDevDatabase();
    const referenced = useDevDatabase();
    const backfillName = ['--backfill', 'User.name'];
    const user = (fields: string) => `model User {\n  id Int @id\n${fields}  @@map("user")\n}\n\n`;
    const fillName = (ctx: JourneyContext) =>
      fillBackfill(
        ctx,
        'User.name',
        'SELECT id FROM "user" WHERE "name" IS NULL LIMIT 1',
        `UPDATE "user" SET "name" = 'x' WHERE "name" IS NULL`,
      );

    it(
      'drops a table whose key name a new table takes first, says so, and applies',
      async () => {
        const ctx = journey(named.connectionString);
        const table = (name: string) =>
          `model ${name} {\n  id Int @id(map: "entry_pkey")\n  @@map("${name.toLowerCase()}")\n}\n`;
        await migrated(ctx, `${user('')}${table('Entry')}`);
        await sql(named.connectionString, 'INSERT INTO "user" (id) VALUES (1)');

        const warnings = await plan(ctx, `${user('  name String\n')}${table('Item')}`, [
          '--delete',
          'Entry',
          ...backfillName,
        ]);
        expect(warnings.map(({ code, summary }) => ({ code, summary }))).toEqual([
          {
            code: 'MIGRATION.DROP_BEFORE_BACKFILL',
            summary:
              'If the new values come from table "entry", use two migrations: this plan drops it before the backfill, which cannot read it.',
          },
        ]);

        fillName(ctx);
        await applyAndSettle(ctx);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'drops a table that references a dropped unique index first, says so, and applies',
      async () => {
        const ctx = journey(referenced.connectionString);
        await migrated(
          ctx,
          `${user('  code String\n  notes Note[]\n  @@index([code], map: "user_code_uidx", unique: true)\n')}model Note {
  id       Int    @id
  userCode String
  user     User   @relation(fields: [userCode], references: [code])
  @@map("note")
}
`,
        );
        await sql(referenced.connectionString, `INSERT INTO "user" (id, code) VALUES (1, 'a')`);
        await sql(
          referenced.connectionString,
          `INSERT INTO "note" (id, "userCode") VALUES (1, 'a')`,
        );

        const warnings = await plan(ctx, user('  code String\n  name String\n'), [
          '--delete',
          'Note',
          ...backfillName,
        ]);
        expect(warnings.map(({ code }) => code)).toEqual(['MIGRATION.DROP_BEFORE_BACKFILL']);

        fillName(ctx);
        await applyAndSettle(ctx);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Postgres: backfills that take one constant', () => {
    const db = useDevDatabase();

    it(
      'keep the order, print no warning about the drops, and store what is written as it is',
      async () => {
        const ctx = journey(db.connectionString);
        const tasks = (place: string, bug: string) => `type Place {
${place}}

model Task {
  id    Int   @id
  type  String
  place Place
  @@discriminator(type)
  @@map("task")
}

model Bug {
${bug}  @@base(Task, "bug")
}
`;
        await migrated(ctx, tasks('  city String\n', '  size String\n'));
        await sql(
          db.connectionString,
          `INSERT INTO "task" (id, type, place, size) VALUES (1, 'bug', '{"city": "Rome"}', 'big')`,
        );

        expect(
          await plan(ctx, tasks('  city String\n  country String\n', '  width String\n'), [
            '--delete',
            'Bug.size',
            '--backfill',
            'Bug.width',
            '--backfill',
            'Place.country',
          ]),
        ).toEqual([]);
        const scaffold = readFileSync(scaffoldPath(ctx), 'utf-8');
        writeFileSync(
          scaffoldPath(ctx),
          scaffold.replace(
            /placeholder\((['"])(?:Bug\.width|Place\.country):value\1\)/g,
            `'"size"'`,
          ),
        );
        await applyAndSettle(ctx);
        const rows = await sql(db.connectionString, 'SELECT * FROM "task"');
        expect(rows.rows).toEqual([
          { id: 1, type: 'bug', place: { city: 'Rome', country: '"size"' }, width: '"size"' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
