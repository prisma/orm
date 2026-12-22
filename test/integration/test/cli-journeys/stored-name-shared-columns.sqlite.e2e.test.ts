/**
 * Fields of two models of one table that share a column, kept by a hand-written migration (SQLite).
 *
 * The SQLite twin of `stored-name-shared-columns.e2e.test.ts`. Each journey runs through `migration plan` only, since a hand-written migration is the route its refusal offers there.
 *
 * - C1: `Task.title` and `Bug.label` share column `title`, and `--rename Bug.label:Bug.heading` moves `Bug` to a column of its own. This release refuses the first schema at emit, so the migration snapshot records it, as an earlier release wrote it. The statement is refused, since the values of `Task.title` would not move. The hand-written migration its advice describes adds column `heading` and copies the label of each bug into it.
 * - C2: `Epic.a` moves from column `x` to `z`, and `--rename Bug.b:Bug.c` moves `Bug` from column `y` to `z` too. The statement is refused, since column `z` would also store the values of `Epic.a`. The hand-written migration its advice describes renames `x` to `z`, copies `b` of each bug into it, and drops `y`.
 *
 * Each journey reads every row back and ends with `db verify --schema-only` clean and a further plan empty.
 */

import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { timeouts } from '../utils/journey-test-helpers';
import {
  emit,
  expectSettled,
  migrateByHand,
  recordFieldOnBaseColumn,
  refusal,
  rows,
  sqliteJourney,
  start,
} from '../utils/stored-name-journeys';

function tasks(taskField: string, bugField: string, epicField = 'scope String?'): string {
  return `// use prisma-8

model Task {
  id   Int    @id
  type String
  ${taskField}
  @@discriminator(type)
  @@map("task")
}

model Bug {
  ${bugField}
  @@base(Task, "bug")
}

model Epic {
  ${epicField}
  @@base(Task, "epic")
}
`;
}

const SPLIT_REFUSAL = {
  code: 'MIGRATION.PLANNING_FAILED',
  severity: 'error',
  summary: 'Migration planning failed',
  why: 'Cannot rename column "task"."title" to "heading": column "title" also stores field "Task.title"',
  nextActions: [
    {
      kind: 'user-choice',
      label:
        'A column rename moves the values of every row, and the values of field "Task.title" do not move to column "heading". Moving the values of one field out of a column it shares with others is a data migration, which a plan does not write. Leave out this statement to plan the change without moving them: the plan then asks about the data it drops. A question about field "Bug.label" offers this same rename again, which is refused again for the same reason. Answer it with --delete, which it also offers: that plans the change and deletes the data. To keep the data with `prisma migration plan`, write this change as a hand-written migration instead: run `prisma migration new`; then, in the operations of the migration.ts it writes, rewrite the values of field "Bug.label" into column "heading" yourself, with the other operations of the change; then run that migration.ts to emit its ops.json.',
    },
  ],
  meta: {
    conflicts: [
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename column "task"."title" to "heading": column "title" also stores field "Task.title"',
        why: 'A column rename moves the values of every row, and the values of field "Task.title" do not move to column "heading". Moving the values of one field out of a column it shares with others is a data migration, which a plan does not write. Leave out this statement to plan the change without moving them: the plan then asks about the data it drops. A question about field "Bug.label" offers this same rename again, which is refused again for the same reason. Answer it with --delete, which it also offers: that plans the change and deletes the data. To keep the data with `prisma migration plan`, write this change as a hand-written migration instead: run `prisma migration new`; then, in the operations of the migration.ts it writes, rewrite the values of field "Bug.label" into column "heading" yourself, with the other operations of the change; then run that migration.ts to emit its ops.json.',
        location: {
          entityKind: 'table',
          entityName: 'task',
          column: 'title',
        },
        refusedStatement: {
          kind: 'rename',
          entity: 'field',
          from: {
            model: 'Bug',
            field: 'label',
          },
          to: {
            model: 'Bug',
            field: 'heading',
          },
        },
      },
    ],
  },
  docsUrl: 'https://www.prisma.io/docs/orm/reference/error-reference#MIGRATION.PLANNING_FAILED',
};

const MERGE_REFUSAL = {
  code: 'MIGRATION.PLANNING_FAILED',
  severity: 'error',
  summary: 'Migration planning failed',
  why: 'Cannot rename column "task"."y" to "z": column "z" also stores field "Epic.a", whose values are not in column "y"',
  nextActions: [
    {
      kind: 'user-choice',
      label:
        'A column rename moves the values of one column, and column "z" would also store the values of field "Epic.a". Moving the values of two columns into one is a data migration, which a plan does not write. Leave out this statement to plan the change without moving them: the plan then asks about the data it drops. A question about field "Bug.b" offers this same rename again, which is refused again for the same reason. Answer it with --delete, which it also offers: that plans the change and deletes the data. To keep the data with `prisma migration plan`, write this change as a hand-written migration instead: run `prisma migration new`; then, in the operations of the migration.ts it writes, rewrite the values of field "Bug.b", and those of field "Epic.a" that column "z" does not already hold, into column "z" yourself, with the other operations of the change; then run that migration.ts to emit its ops.json.',
    },
  ],
  meta: {
    conflicts: [
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename column "task"."y" to "z": column "z" also stores field "Epic.a", whose values are not in column "y"',
        why: 'A column rename moves the values of one column, and column "z" would also store the values of field "Epic.a". Moving the values of two columns into one is a data migration, which a plan does not write. Leave out this statement to plan the change without moving them: the plan then asks about the data it drops. A question about field "Bug.b" offers this same rename again, which is refused again for the same reason. Answer it with --delete, which it also offers: that plans the change and deletes the data. To keep the data with `prisma migration plan`, write this change as a hand-written migration instead: run `prisma migration new`; then, in the operations of the migration.ts it writes, rewrite the values of field "Bug.b", and those of field "Epic.a" that column "z" does not already hold, into column "z" yourself, with the other operations of the change; then run that migration.ts to emit its ops.json.',
        location: {
          entityKind: 'table',
          entityName: 'task',
          column: 'y',
        },
        refusedStatement: {
          kind: 'rename',
          entity: 'field',
          from: {
            model: 'Bug',
            field: 'b',
          },
          to: {
            model: 'Bug',
            field: 'c',
          },
        },
      },
    ],
  },
  docsUrl: 'https://www.prisma.io/docs/orm/reference/error-reference#MIGRATION.PLANNING_FAILED',
};

withTempDir(({ createTempDir }) => {
  describe('Journey C1 (SQLite): a variant field leaves the column it shares with a base field', () => {
    it(
      'is refused, and the hand-written migration its advice describes keeps the values of Bug.label',
      async () => {
        const journey = sqliteJourney(createTempDir, 'migration plan');
        await start(
          journey,
          tasks('title String?', ''),
          `INSERT INTO "task" (id, type, title, scope) VALUES (1, 'bug', 'crash', NULL), (2, 'epic', 'plan', 'big'), (3, 'bug', NULL, NULL)`,
          'C1.01',
        );
        recordFieldOnBaseColumn(journey, {
          base: 'Task',
          baseField: 'title',
          variant: 'Bug',
          field: 'label',
          column: 'title',
        });
        await emit(journey, tasks('title String?', 'heading String?'), 'C1.02');
        expect(
          await refusal(journey, ['--rename', 'Bug.label:Bug.heading'], 'C1.03'),
          'C1.03: the statement is refused',
        ).toEqual(SPLIT_REFUSAL);

        await migrateByHand(
          journey,
          ['rawSql'],
          `      this.addColumn({
        table: 'task',
        column: { name: 'heading', typeSql: 'TEXT', nullable: true, codecRef: { codecId: 'sqlite/text@1' } },
      }),
      rawSql({
        id: 'data_migration.bug-label-into-heading',
        label: 'Copy the label of each bug into "heading"',
        operationClass: 'data',
        target: { id: 'sqlite' },
        precheck: [],
        execute: [{ description: 'copy the label of each bug into "heading"', sql: 'UPDATE "task" SET heading = title WHERE type = \\'bug\\'' }],
        postcheck: [],
      }),`,
          'C1.04',
        );

        expect(
          await rows(journey, 'SELECT id, type, title, heading FROM "task" ORDER BY id'),
          'C1.05: heading holds the label of each bug, and title is unchanged',
        ).toEqual([
          { id: 1, type: 'bug', title: 'crash', heading: 'crash' },
          { id: 2, type: 'epic', title: 'plan', heading: null },
          { id: 3, type: 'bug', title: null, heading: null },
        ]);
        await expectSettled(journey, 'C1.06');
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Journey C2 (SQLite): two variant fields move into one column', () => {
    it(
      'is refused, and the hand-written migration its advice describes keeps b in each bug row and a in each epic row',
      async () => {
        const journey = sqliteJourney(createTempDir, 'migration plan');
        await start(
          journey,
          tasks('', 'b String? @map("y")', 'a String? @map("x")'),
          `INSERT INTO "task" (id, type, x, y) VALUES (1, 'bug', NULL, 'b1'), (2, 'epic', 'a2', NULL), (3, 'bug', NULL, NULL)`,
          'C2.01',
        );
        await emit(journey, tasks('', 'c String? @map("z")', 'a String? @map("z")'), 'C2.02');
        expect(
          await refusal(journey, ['--rename', 'Bug.b:Bug.c'], 'C2.03'),
          'C2.03: the statement is refused',
        ).toEqual(MERGE_REFUSAL);

        await migrateByHand(
          journey,
          ['rawSql'],
          `      ...this.renameColumn({
        table: 'task',
        column: 'x',
        to: 'z',
      }),
      rawSql({
        id: 'data_migration.bug-b-into-z',
        label: 'Copy b of each bug into "z"',
        operationClass: 'data',
        target: { id: 'sqlite' },
        precheck: [],
        execute: [{ description: 'copy b of each bug into "z"', sql: 'UPDATE "task" SET z = y WHERE type = \\'bug\\'' }],
        postcheck: [],
      }),
      this.dropColumn({ table: 'task', column: 'y' }),`,
          'C2.04',
        );

        expect(
          await rows(journey, 'SELECT id, type, z FROM "task" ORDER BY id'),
          'C2.05: z holds b of each bug, even where b is NULL, and a of each epic',
        ).toEqual([
          { id: 1, type: 'bug', z: 'b1' },
          { id: 2, type: 'epic', z: 'a2' },
          { id: 3, type: 'bug', z: null },
        ]);
        await expectSettled(journey, 'C2.06');
      },
      timeouts.spinUpPpgDev,
    );
  });
});
