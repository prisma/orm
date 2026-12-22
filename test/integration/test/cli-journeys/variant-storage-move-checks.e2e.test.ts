/**
 * A variant that gains or loses a table of its own, and a variant's field that leaves a column another variant keeps (Postgres).
 *
 * `Task` is stored in table `task` and discriminated by `type`; `Bug` and `Chore` are its variants. Without `@@map` a variant shares `task`; with `@@map("bug")` it has its own table, joined to `task` by `id`.
 *
 * - V1: `Bug` gains `@@map("bug")` while bug rows exist. The plan does not move their values: it starts with a check that stops it before it changes anything, and `migration plan` prints a notice that says so. The hand-written migration the message describes copies each bug into `bug` in a data transform, as the migrations guide teaches, and keeps every value. Column `note`, which `Chore` still maps, stays, and the plan clears the bugs' copies from it.
 * - V2: the same change with no bug rows applies with no question, keeps `note` for the chores, drops the required check of `Bug.severity` before its column, and ends by clearing `note` in bug rows, which here changes nothing.
 * - V3: `Bug` loses its own table while bug rows exist: the check stops the plan, and the hand-written migration copies each bug back into `task`; the required check of `Bug.severity` is added after the copy.
 * - V4: with no bug rows, losing the table applies and adds the required check.
 * - V5: `Bug`, with no fields, gains a table of its own while bug rows exist: the check stops the plan. With the bugs deleted, the same migration applies with no question, and the chores stay.
 * - V6: `Bug.severity` and `Chore.severity` are both required in column `severity`; `Bug` gains a table of its own with no bug rows. The column stays, and its check is replaced by one that requires it in chore rows only.
 * - R1: `Bug.note` becomes `Bug.remark` while `Chore.note` keeps column `note`. The plan asks before it clears the bugs' notes, with `--delete Bug.note` and the hand-written route; with `--delete Bug.note` the notes of bugs are cleared and the chores keep theirs.
 * - R2: the same change with `Bug.note` required, once with `Chore.note` optional and once required. The plan drops the required check of `note`, or rewrites it to require the column in chore rows only, before it clears the bugs' notes.
 *
 * Every journey runs through `migration plan` and `db migrate`, and through `db update`.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineDiagnostics,
  engineError,
  latestMigrationDirName,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';
import {
  COMMANDS,
  columnNames,
  emit,
  execute,
  expectSettled,
  planAndApply,
  postgresJourney,
  refusal,
  rows,
  run,
  type StoredNameJourney,
  start,
  tableNames,
} from '../utils/stored-name-journeys';

function tasks(bug: { readonly fields: string; readonly table: boolean }, chore: string): string {
  return `// use prisma-8

model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("task")
}

model Bug {
${bug.fields}  @@base(Task, "bug")
${bug.table ? '  @@map("bug")\n' : ''}}

model Chore {
${chore}  @@base(Task, "chore")
}
`;
}

const BUG_FIELDS = '  severity String\n  note     String?\n';
const CHORE_FIELDS = '  note String?\n';
const SHARED = tasks({ fields: BUG_FIELDS, table: false }, CHORE_FIELDS);
const OWN_TABLE = tasks({ fields: BUG_FIELDS, table: true }, CHORE_FIELDS);

const CHECK = `Check that "task" holds no row whose "type" is 'bug'`;

const TO_OWN_TABLE = `Variant "Bug" moves from table "task" to a table of its own, "bug", and the migration does not move the values of its rows. It starts with a check that stops it before it changes anything while "task" holds a row whose "type" is 'bug'.`;
const TO_BASE_TABLE = `Variant "Bug" moves from its own table "bug" into table "task", and the migration does not move the values of its rows. It starts with a check that stops it before it changes anything while "task" holds a row whose "type" is 'bug'.`;

/** The operations of a `migration.ts`, one block per operation, between `return [` and `];`. */
function operationBlocks(source: string): {
  readonly before: string;
  readonly blocks: readonly string[];
  readonly after: string;
} {
  const start = source.indexOf('return [\n') + 'return [\n'.length;
  const end = source.indexOf('\n    ];', start);
  const blocks = source
    .slice(start, end)
    .split(/\n(?= {6}(?:this\.|rawSql\())/)
    .map((block) => block.replace(/\n$/, ''));
  return { before: source.slice(0, start), blocks, after: source.slice(end) };
}

/** The client whose raw lane the hand-written copy uses, declared above the migration class. */
const RAW_LANE_CLIENT = `import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';

const db = postgres({ contract: contractFromJson<End>(endContract) });

`;

/**
 * The copy as the migrations guide teaches it on PostgreSQL: a data transform over the end contract whose `check` finds the bug rows not yet copied, and whose `run` is a raw-lane query, because the query builder cannot express the copy yet. The comment records that choice, as the guide asks.
 */
function copyTransform(
  name: string,
  copy: { readonly check: string; readonly run: string },
): string {
  return `      // The user chose raw SQL for this copy: the SQL query builder cannot express it yet (prisma/orm#30488, prisma/orm#30489).
      this.dataTransform(this.endContract, '${name}', {
        check: () => db.raw.sql\`${copy.check}\`.returnsRow({ id: 'pg/int4@1' }),
        run: () => db.raw.sql\`${copy.run}\`.affectedCount(),
      }),`;
}

/**
 * Follows the route the check's message gives, as a user does: plans the change with `migration plan` from the `db` ref when `db update` refused it, then in the planned `migration.ts` deletes the check, adds `copy` where `isCopiedFrom` says the old storage is still there and the new storage exists, moving the steps `removesOld` picks after it; runs `migration.ts`, and applies it with `db migrate`.
 */
async function moveByHand(
  journey: StoredNameJourney,
  edit: {
    readonly copy: string;
    readonly after: (block: string) => boolean;
    readonly removesOld: (block: string) => boolean;
  },
  label: string,
): Promise<void> {
  if (journey.command === 'db update') {
    const planned = await runMigrationPlan(journey, ['--name', 'move-bug']);
    expect(planned.exitCode, `${label}: migration plan: ${planned.stderr}`).toBe(0);
  }
  const dir = join(journey.testDir, 'migrations', 'app', latestMigrationDirName(journey));
  const file = join(dir, 'migration.ts');
  const { before, blocks, after } = operationBlocks(readFileSync(file, 'utf-8'));
  expect(blocks[0], `${label}: the plan starts with the check`).toContain(
    "id: 'requireNoVariantRows.task.bug'",
  );
  const kept = blocks.slice(1).filter((block) => !edit.removesOld(block));
  const removing = blocks.slice(1).filter(edit.removesOld);
  const fromEnd = [...kept].reverse().findIndex(edit.after);
  const at = fromEnd === -1 ? 0 : kept.length - fromEnd;
  expect(at, `${label}: the step the copy follows`).toBeGreaterThan(0);
  const written = [...kept.slice(0, at), edit.copy, ...removing, ...kept.slice(at)];
  const header = before.replace(
    /export default class M /,
    `${RAW_LANE_CLIENT}export default class M `,
  );
  expect(header, `${label}: the client goes above the class`).not.toBe(before);
  writeFileSync(file, `${header}${written.join('\n')}${after}`, 'utf-8');
  const source = readFileSync(file, 'utf-8');
  const clear = source.indexOf('this.clearVariantColumn(');
  if (clear !== -1) {
    expect(
      source.indexOf('this.dataTransform('),
      `${label}: the copy runs before the clear`,
    ).toBeLessThan(clear);
  }
  const emitted = await selfEmitMigration(journey, ['--dir', dir]);
  expect(emitted.exitCode, `${label}: run migration.ts: ${emitted.stderr}`).toBe(0);
  const migrate = await runMigrate(journey);
  expect(migrate.exitCode, `${label}: migrate: ${migrate.stderr}`).toBe(0);
}

/**
 * Runs the journey's command for the emitted contract, which moves `Bug` while bug rows exist, and expects it to stop at the check before changing anything. `migration plan` writes the plan, with the notice, and `db migrate` stops; `db update` stops.
 */
async function stopsAtCheck(
  journey: StoredNameJourney,
  notice: string,
  label: string,
): Promise<string> {
  const tables = await tableNames(journey);
  const columns = await columnNames(journey, 'task');
  let failed: Parameters<typeof engineError>[0];
  if (journey.command === 'migration plan') {
    const planned = await run(journey, []);
    expect(planned.exitCode, `${label}: migration plan: ${planned.stderr}`).toBe(0);
    expect(
      engineDiagnostics(planned).map(({ code, summary }) => ({ code, summary })),
      `${label}: migration plan prints the notice`,
    ).toContainEqual({ code: 'MIGRATION.VARIANT_ROWS_NOT_MOVED', summary: notice });
    const dir = join(journey.testDir, 'migrations', 'app', latestMigrationDirName(journey));
    expect(readFileSync(join(dir, 'migration.ts'), 'utf-8'), `${label}: migration.ts`).toContain(
      notice.replaceAll("'", "\\'"),
    );
    failed = await runMigrate(journey, ['--json']);
  } else {
    failed = await run(journey, []);
  }
  expect(failed.exitCode, `${label}: the apply stops`).not.toBe(0);
  const error = engineError(failed);
  expect(error?.code, `${label}: ${JSON.stringify(error)}`).toBe('MIGRATION.PRECHECK_FAILED');
  expect(await tableNames(journey), `${label}: no table changed`).toEqual(tables);
  expect(await columnNames(journey, 'task'), `${label}: no column changed`).toEqual(columns);
  return error?.summary ?? '';
}

withTempDir(({ createTempDir }) => {
  for (const command of COMMANDS) {
    describe(`V1 (${command}): Bug gains a table of its own while bugs exist`, () => {
      const db = useDevDatabase();

      it(
        'stops at the check, and the hand-written move keeps every value',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          await start(
            journey,
            SHARED,
            `INSERT INTO task (id, title, type, severity, note) VALUES (1, 'crash', 'bug', 'high', 'n1'), (2, 'sweep', 'chore', NULL, 'n2')`,
            'V1.01',
          );
          await emit(journey, OWN_TABLE, 'V1.02');
          const summary = await stopsAtCheck(journey, TO_OWN_TABLE, 'V1.03');
          expect(summary).toBe(
            `"task" holds 1 row whose "type" is 'bug'. ${TO_OWN_TABLE} To keep those rows, write the move by hand in the migration that holds this check. With \`prisma db update\` there is none yet: write it with \`prisma migration plan\`, or start an empty one with \`prisma migration new\`, and apply it with \`prisma db migrate\`. In it, add a data transform that copies the values of each Bug row from "task" into table "bug" by "id". It must run after the step that creates "bug" and before the steps that drop the columns of Bug from "task", so move those steps after it. MySQL has no data transform yet: there, write the copy as a \`rawSql\` step, and record beside it that raw SQL was chosen. Other variants still store "note" in "task": on PostgreSQL the migration clears it in the Bug rows with a \`clearVariantColumn\` step, so the copy must also run before that step; on SQLite and MySQL, the data transform must also set that column to NULL in the Bug rows after copying them. Then delete the operation \`requireNoVariantRows.task.bug\`, which holds this check, and run node on migration.ts to write ops.json again.`,
          );

          await moveByHand(
            journey,
            {
              copy: copyTransform('copy-bugs', {
                check: `SELECT task.id FROM "public"."task" WHERE task.type = 'bug' AND NOT EXISTS (SELECT 1 FROM "public"."bug" WHERE bug.id = task.id) LIMIT 1`,
                run: `INSERT INTO "public"."bug" (id, severity, note) SELECT id, severity, note FROM "public"."task" WHERE type = 'bug' AND NOT EXISTS (SELECT 1 FROM "public"."bug" WHERE bug.id = task.id)`,
              }),
              after: (block) => block.includes('this.addForeignKey('),
              removesOld: (block) =>
                block.includes("table: 'task'") &&
                (block.includes('this.dropColumn(') || block.includes('this.dropCheckConstraint(')),
            },
            'V1.04',
          );
          expect(await rows(journey, 'SELECT id, severity, note FROM bug ORDER BY id')).toEqual([
            { id: 1, severity: 'high', note: 'n1' },
          ]);
          expect(await rows(journey, 'SELECT id, type, note FROM task ORDER BY id')).toEqual([
            { id: 1, type: 'bug', note: null },
            { id: 2, type: 'chore', note: 'n2' },
          ]);
          expect(await columnNames(journey, 'task')).toEqual(['id', 'note', 'title', 'type']);
          await expectSettled(journey, 'V1.05');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`V2 (${command}): Bug gains a table of its own with no bugs`, () => {
      const db = useDevDatabase();

      it(
        'applies with no question, and keeps the column Chore maps',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          await start(
            journey,
            SHARED,
            `INSERT INTO task (id, title, type, note) VALUES (2, 'sweep', 'chore', 'n2')`,
            'V2.01',
          );
          await emit(journey, OWN_TABLE, 'V2.02');
          const planned = await planAndApply(journey, [], 'V2.03');
          expect(planned.map(({ label }) => label)).toEqual([
            CHECK,
            'Drop check constraint "task_severity_required_0acaa756" on "task"',
            'Drop column "severity" from "task"',
            'Create table "bug"',
            'Add foreign key "bug_id_fkey" on "bug"',
            `Clear "note" in the rows of "task" whose "type" is 'bug'`,
          ]);
          expect(await columnNames(journey, 'task')).toEqual(['id', 'note', 'title', 'type']);
          expect(await columnNames(journey, 'bug')).toEqual(['id', 'note', 'severity']);
          expect(await rows(journey, 'SELECT id, note FROM task ORDER BY id')).toEqual([
            { id: 2, note: 'n2' },
          ]);
          await expectSettled(journey, 'V2.04');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`V3 (${command}): Bug loses its own table while bugs exist`, () => {
      const db = useDevDatabase();

      it(
        'stops at the check, and the hand-written move keeps every value and then requires severity',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          await start(
            journey,
            OWN_TABLE,
            `INSERT INTO task (id, title, type, note) VALUES (1, 'crash', 'bug', NULL), (2, 'sweep', 'chore', 'n2'); INSERT INTO bug (id, severity, note) VALUES (1, 'high', 'n1')`,
            'V3.01',
          );
          await emit(journey, SHARED, 'V3.02');
          const summary = await stopsAtCheck(journey, TO_BASE_TABLE, 'V3.03');
          expect(summary).toContain(
            `add a data transform that copies the values of each Bug row from table "bug" into "task" by "id". It must run after the steps that add the columns of Bug to "task" and before the step that drops "bug" and any check over those columns, so move those steps after it.`,
          );

          await moveByHand(
            journey,
            {
              copy: copyTransform('copy-bugs-back', {
                check: `SELECT task.id FROM "public"."task" JOIN "public"."bug" ON bug.id = task.id WHERE task.severity IS DISTINCT FROM bug.severity OR task.note IS DISTINCT FROM bug.note LIMIT 1`,
                run: `UPDATE "public"."task" SET severity = bug.severity, note = bug.note FROM "public"."bug" WHERE bug.id = task.id`,
              }),
              after: (block) => block.includes('this.addColumn('),
              removesOld: (block) =>
                block.includes('this.dropTable(') || block.includes('this.addCheckConstraint('),
            },
            'V3.04',
          );
          expect(await tableNames(journey)).toEqual(['task']);
          expect(
            await rows(journey, 'SELECT id, type, severity, note FROM task ORDER BY id'),
          ).toEqual([
            { id: 1, type: 'bug', severity: 'high', note: 'n1' },
            { id: 2, type: 'chore', severity: null, note: 'n2' },
          ]);
          await expect(
            execute(journey, `INSERT INTO task (id, title, type) VALUES (3, 'flaky', 'bug')`),
          ).rejects.toThrow(/task_severity_required_[0-9a-f]{8}/);
          await expectSettled(journey, 'V3.05');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`V4 (${command}): Bug loses its own table with no bugs`, () => {
      const db = useDevDatabase();

      it(
        'applies with no question, and requires severity in bug rows',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          await start(
            journey,
            OWN_TABLE,
            `INSERT INTO task (id, title, type, note) VALUES (2, 'sweep', 'chore', 'n2')`,
            'V4.01',
          );
          await emit(journey, SHARED, 'V4.02');
          const planned = await planAndApply(journey, [], 'V4.03');
          expect(planned.map(({ label }) => label)).toEqual([
            CHECK,
            'Drop table "bug"',
            'Add column "severity" to "task"',
            'Add check constraint "task_severity_required_0acaa756" on "task"',
          ]);
          expect(await tableNames(journey)).toEqual(['task']);
          await expect(
            execute(journey, `INSERT INTO task (id, title, type) VALUES (3, 'flaky', 'bug')`),
          ).rejects.toThrow(/task_severity_required_[0-9a-f]{8}/);
          await expectSettled(journey, 'V4.04');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`V5 (${command}): Bug, with no fields, gains a table of its own while bugs exist`, () => {
      const db = useDevDatabase();

      it(
        'stops at the check, and with no bugs applies with no question',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          await start(
            journey,
            tasks({ fields: '', table: false }, CHORE_FIELDS),
            `INSERT INTO task (id, title, type, note) VALUES (1, 'crash', 'bug', NULL), (2, 'sweep', 'chore', 'n2')`,
            'V5.01',
          );
          await emit(journey, tasks({ fields: '', table: true }, CHORE_FIELDS), 'V5.02');
          expect(await stopsAtCheck(journey, TO_OWN_TABLE, 'V5.03')).toContain(
            `"task" holds 1 row whose "type" is 'bug'.`,
          );

          await execute(journey, `DELETE FROM task WHERE type = 'bug'`);
          if (journey.command === 'migration plan') {
            const migrate = await runMigrate(journey);
            expect(migrate.exitCode, `V5.04: migrate: ${migrate.stderr}`).toBe(0);
          } else {
            const planned = await planAndApply(journey, [], 'V5.04');
            expect(planned.map(({ label }) => label)).toEqual([
              CHECK,
              'Create table "bug"',
              'Add foreign key "bug_id_fkey" on "bug"',
            ]);
          }
          expect(await tableNames(journey)).toEqual(['bug', 'task']);
          expect(await rows(journey, 'SELECT id, type, note FROM task ORDER BY id')).toEqual([
            { id: 2, type: 'chore', note: 'n2' },
          ]);
          await expectSettled(journey, 'V5.05');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`V6 (${command}): Bug and Chore both require severity, and Bug gains a table of its own`, () => {
      const db = useDevDatabase();

      it(
        'keeps the column, and its check requires it in chore rows only',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          const chore = '  severity String\n';
          await start(
            journey,
            tasks({ fields: '  severity String\n', table: false }, chore),
            `INSERT INTO task (id, title, type, severity) VALUES (2, 'sweep', 'chore', 'low')`,
            'V6.01',
          );
          await emit(
            journey,
            tasks({ fields: '  severity String\n', table: true }, chore),
            'V6.02',
          );
          const planned = await planAndApply(journey, [], 'V6.03');
          expect(planned.map(({ label }) => label)).toEqual([
            CHECK,
            'Drop check constraint "task_severity_required_9a0a71bb" on "task"',
            'Create table "bug"',
            'Add check constraint "task_severity_required_c0cb7d65" on "task"',
            'Add foreign key "bug_id_fkey" on "bug"',
            `Clear "severity" in the rows of "task" whose "type" is 'bug'`,
          ]);
          expect(await columnNames(journey, 'task')).toEqual(['id', 'severity', 'title', 'type']);
          expect(
            await rows(
              journey,
              `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname LIKE 'task_severity_required_%'`,
            ),
          ).toEqual([
            { definition: `CHECK (((type <> 'chore'::text) OR (severity IS NOT NULL)))` },
          ]);
          await expectSettled(journey, 'V6.04');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`R1 (${command}): Bug.note becomes Bug.remark while Chore.note keeps the column`, () => {
      const db = useDevDatabase();

      it(
        'asks before clearing the notes of bugs, and --delete Bug.note clears only those',
        async () => {
          const journey = postgresJourney(db.connectionString, createTempDir, command);
          await start(
            journey,
            tasks({ fields: '  note String?\n', table: false }, CHORE_FIELDS),
            `INSERT INTO task (id, title, type, note) VALUES (1, 'crash', 'bug', 'n1'), (2, 'sweep', 'chore', 'n2')`,
            'R1.01',
          );
          await emit(
            journey,
            tasks({ fields: '  remark String?\n', table: false }, CHORE_FIELDS),
            'R1.02',
          );
          const asked = await refusal(journey, [], 'R1.03');
          expect(asked.code).toBe('CLI.CONSENT_REQUIRED');
          expect(asked.meta).toMatchObject({ subject: 'Bug.note', verbs: ['rename', 'delete'] });
          expect(asked.why).toContain(`Clear "note" in the rows of "task" whose "type" is 'bug'`);
          expect(JSON.stringify(asked)).toContain(
            'Column \\"note\\" of \\"task\\" also stores field \\"Chore.note\\", so it stays, and a rename of \\"Bug.note\\" cannot move it either',
          );

          await planAndApply(journey, ['--delete', 'Bug.note'], 'R1.04');
          expect(
            await rows(journey, 'SELECT id, type, note, remark FROM task ORDER BY id'),
          ).toEqual([
            { id: 1, type: 'bug', note: null, remark: null },
            { id: 2, type: 'chore', note: 'n2', remark: null },
          ]);
          await expectSettled(journey, 'R1.05');
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    for (const chore of [
      {
        note: 'String?',
        checks: ['Drop check constraint "task_note_required_4ca8c2b0" on "task"'],
        check: [],
      },
      {
        note: 'String',
        checks: [
          'Drop check constraint "task_note_required_a9a8e709" on "task"',
          'Add check constraint "task_note_required_76b129b5" on "task"',
        ],
        check: [{ definition: `CHECK (((type <> 'chore'::text) OR (note IS NOT NULL)))` }],
      },
    ]) {
      describe(`R2 (${command}): Bug.note, required, becomes Bug.remark while Chore.note ${chore.note} keeps the column`, () => {
        const db = useDevDatabase();

        it(
          'clears the notes of bugs after the required check stops covering them',
          async () => {
            const journey = postgresJourney(db.connectionString, createTempDir, command);
            const choreFields = `  note ${chore.note}\n`;
            await start(
              journey,
              tasks({ fields: '  note String\n', table: false }, choreFields),
              `INSERT INTO task (id, title, type, note) VALUES (1, 'crash', 'bug', 'n1'), (2, 'sweep', 'chore', 'n2')`,
              'R2.01',
            );
            await emit(
              journey,
              tasks({ fields: '  remark String?\n', table: false }, choreFields),
              'R2.02',
            );
            const asked = await refusal(journey, [], 'R2.03');
            expect(asked.meta).toMatchObject({ subject: 'Bug.note', verbs: ['rename', 'delete'] });

            const planned = await planAndApply(journey, ['--delete', 'Bug.note'], 'R2.04');
            const [dropCheck, ...addCheck] = chore.checks;
            expect(planned.map(({ label }) => label)).toEqual([
              dropCheck,
              'Add column "remark" to "task"',
              ...addCheck,
              `Clear "note" in the rows of "task" whose "type" is 'bug'`,
            ]);
            expect(
              await rows(journey, 'SELECT id, type, note, remark FROM task ORDER BY id'),
            ).toEqual([
              { id: 1, type: 'bug', note: null, remark: null },
              { id: 2, type: 'chore', note: 'n2', remark: null },
            ]);
            expect(
              await rows(
                journey,
                `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname LIKE 'task_note_required_%'`,
              ),
            ).toEqual(chore.check);
            await expectSettled(journey, 'R2.05');
          },
          timeouts.spinUpPpgDev * 2,
        );
      });
    }
  }
});
