/**
 * Journeys of a reused column on PostgreSQL that has a check, and of a reused key column whose refusal gives a route: each follows the answer or the route to the end, with rows.
 */

import { expect } from 'vitest';
import { engineError, parseJsonOutput } from './journey-test-helpers';
import {
  emit,
  execute,
  expectSettled,
  planAndApply,
  refusal,
  rows,
  run,
  type StoredNameJourney,
  start,
} from './stored-name-journeys';

const statusContract = (field: string, extra = '') => `// use prisma-8

enum Status {
  @@type("pg/text@1")
  OPEN = "open"
  DONE = "done"
}

model Task {
  id     Int     @id
  ${field} Status? @map("state")
${extra}  @@map("task")
}
`;

const checksOf = (journey: StoredNameJourney) =>
  rows(
    journey,
    `SELECT conname FROM pg_constraint WHERE conrelid = 'task'::regclass AND contype = 'c' ORDER BY conname`,
  );

/**
 * Field `Task.status`, a text-backed enum whose column has a check, removed and `Task.phase` added
 * in its column, beside a new column so that `migration plan` writes a migration. `--delete` drops
 * the check and the column, adds the column again, and adds the check back on it.
 */
export async function reusedColumnWithCheckJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    statusContract('status'),
    `INSERT INTO "task" (id, state) VALUES (1, 'open')`,
    'R1.01',
  );
  const checks = await checksOf(journey);
  expect(checks, 'R1.01: the enum column has a check').toHaveLength(1);
  const [{ conname: check } = { conname: '' }] = checks;
  await emit(journey, statusContract('phase ', '  note   String?\n'), 'R1.02');
  expect(await planAndApply(journey, ['--delete', 'Task.status'], 'R1.03')).toEqual([
    { label: `Drop check constraint "${check}" on "task"`, operationClass: 'widening' },
    { label: 'Drop column "state" from "task"', operationClass: 'destructive' },
    { label: 'Add column "note" to "task"', operationClass: 'additive' },
    { label: 'Add column "state" to "task"', operationClass: 'additive' },
    { label: `Add check constraint "${check}" on "task"`, operationClass: 'additive' },
  ]);
  expect(await rows(journey, 'SELECT id, state FROM "task" ORDER BY id')).toEqual([
    { id: 1, state: null },
  ]);
  expect(await checksOf(journey), 'R1.04: the check is back').toEqual(checks);
  await expect(
    execute(journey, `INSERT INTO "task" (id, state) VALUES (2, 'unknown')`),
    'R1.05: the check rejects a value the enum does not have',
  ).rejects.toThrow(check);
  await expectSettled(journey, 'R1.06');
}

const keyColumnContract = (field: string, referenced: string) => `// use prisma-8

model User {
  ${field}
  name  String
  posts Post[]
  @@map("users")
}

model Post {
  id       Int  @id
  authorId Int  @map("author_id")
  author   User @relation(fields: [authorId], references: [${referenced}])
  @@map("posts")
}
`;

/**
 * Field `User.id`, the primary key that `Post` references, removed and `User.userId` added in its
 * column. The refusal's route to values of the new field's own: the rename, then the values of the
 * column and of the references changed by hand.
 */
export async function reusedKeyColumnRouteJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    keyColumnContract('id     Int @id', 'id'),
    `INSERT INTO "users" (id, name) VALUES (1, 'ada'); INSERT INTO "posts" (id, author_id) VALUES (10, 1)`,
    'K2.01',
  );
  await emit(journey, keyColumnContract('userId Int @id @map("id")', 'userId'), 'K2.02');
  const error = await refusal(journey, [], 'K2.03');
  expect(
    (error.nextActions ?? []).map(({ label }) => label).join('\n'),
    'K2.03: the route',
  ).toContain(
    'To give "User.userId" its own values, pass that rename, then, in each database you run it against, make two changes yourself: give column "id" its new values, and set column "author_id" of table "posts" to the new value of the row it refers to.',
  );
  if (journey.command === 'db update') {
    await planAndApply(journey, ['--rename', 'User.id:User.userId'], 'K2.04');
  } else {
    const planned = await run(journey, ['--rename', 'User.id:User.userId']);
    expect(planned.exitCode, `K2.04: ${JSON.stringify(engineError(planned))}`).toBe(0);
    expect(
      parseJsonOutput<{ noOp: boolean }>(planned).noOp,
      'K2.04: the same storage, so no migration',
    ).toBe(true);
  }
  await execute(
    journey,
    `INSERT INTO "users" (id, name) VALUES (2, 'ada'); UPDATE "posts" SET author_id = 2 WHERE author_id = 1; DELETE FROM "users" WHERE id = 1`,
  );
  expect(
    [
      await rows(journey, 'SELECT id, name FROM "users" ORDER BY id'),
      await rows(journey, 'SELECT id, author_id FROM "posts" ORDER BY id'),
    ],
    'K2.05: the new values, and the references to them',
  ).toEqual([[{ id: 2, name: 'ada' }], [{ id: 10, author_id: 2 }]]);
  await expectSettled(journey, 'K2.06');
}
