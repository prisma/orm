/**
 * The project keeps one contract snapshot per storage, and every database at that storage plans from
 * it (Postgres, two databases at one storage).
 *
 * Journey P1: `db init --db` brings a new database to a contract that renames `Account` to `Person`
 * on the same storage. It answers no question, so it keeps the snapshot of `Account` and says so, and
 * `db update` still asks about `Account` against the database that holds its rows, saying that the
 * first answer is recorded for both. Journeys P2 to P4 follow the route `migration plan` gives
 * between contracts of the same storage: change the data by hand in each database, then one
 * `db update` run records the answer. P2 deletes a model's rows in two databases; P3 changes the
 * rows holding an enum value in a required column; P4 gives a new required field values of its own.
 */

import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineError,
  planMigrationAndSelfEmit,
  runDbInit,
  runDbUpdate,
  runMigrate,
  runMigrationPlan,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';
import {
  emit,
  execute,
  postgresJourney,
  rows,
  type StoredNameJourney,
  start,
} from '../utils/stored-name-journeys';

const model = (name: string) => `// use prisma-8

model ${name} {
  id   Int    @id
  name String
  @@map("accounts")
}
`;

const ACCOUNT_SEED = `INSERT INTO "accounts" (id, name) VALUES (1, 'ada'), (2, 'bob')`;
const ACCOUNT_ROWS = [
  { id: 1, name: 'ada' },
  { id: 2, name: 'bob' },
];
const KEPT =
  "the previous version of your contract that db update compares your contract with. Your change needs nothing in the database's structure to change, and the comparison raises questions this run did not answer. The next db update against a database whose structure already matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.";
const SHARED_SNAPSHOT_NOTE =
  "Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.";

function at(journey: StoredNameJourney, connectionString: string): StoredNameJourney {
  return { ...journey, database: { kind: 'postgres', connectionString } };
}

const accounts = (journey: StoredNameJourney) =>
  rows(journey, 'SELECT id, name FROM "accounts" ORDER BY id');

async function dbUpdate(journey: StoredNameJourney, args: readonly string[]) {
  return runDbUpdate(journey, ['--no-interactive', ...args, '--json']);
}

/** `db update` against `url`, which must ask about model `Account` and nothing else. */
async function expectAsksAboutAccount(journey: StoredNameJourney, url: string, label: string) {
  const asked = await dbUpdate(journey, ['--db', url]);
  const error = engineError(asked);
  expect([asked.exitCode, error?.code], `${label}: ${JSON.stringify(error)}`).toEqual([
    2,
    'CLI.CONSENT_REQUIRED',
  ]);
  expect(error?.why, label).toContain(
    'Your contract removes model "Account" and adds model "Person", stored in the same place as "Account", so the rows of "Account" are still there. Renaming keeps them as rows of "Person". Deleting deletes them, so "Person" starts empty.',
  );
  expect(
    error?.why,
    `${label}: the answer is recorded for every database, and which one to give it on`,
  ).toContain(SHARED_SNAPSHOT_NOTE);
}

function expectRoute(why: string | undefined, label: string, parts: readonly string[]): void {
  for (const part of parts) expect(why, `${label}: the route`).toContain(part);
}

/** `migration plan` for the emitted contract, which must ask, and the text of its question. */
async function plannedQuestion(journey: StoredNameJourney, label: string): Promise<string> {
  const planned = await runMigrationPlan(journey, ['--name', 'next', '--json']);
  const question = engineError(planned);
  expect(question?.code, `${label}: ${JSON.stringify(question)}`).toBe('CLI.CONSENT_REQUIRED');
  return question?.why ?? '';
}

/** `migration plan` for the emitted contract, which must now ask nothing and write no migration. */
async function expectPlansNothing(journey: StoredNameJourney, label: string): Promise<void> {
  const planned = await runMigrationPlan(journey, ['--name', 'next', '--json']);
  expect(planned.exitCode, `${label}: ${JSON.stringify(engineError(planned))}`).toBe(0);
}

const statusContract = (member: string) => `// use prisma-8

enum Status {
  @@type("pg/text@1")
  OPEN = "open"
  ${member} = "cancelled"
}

model Task {
  id     Int    @id
  status Status
  @@map("task")
}
`;

const userContract = (field: string) => `// use prisma-8

model User {
  id  Int    @id
  ${field} String @map("n")
  @@map("users")
}
`;

/** Both databases at `Account` with its rows, through a migration; the first is the config's, whose migration advances the `db` ref. */
async function startTwoDatabases(journey: StoredNameJourney, other: string): Promise<void> {
  await emit(journey, model('Account'), 'start');
  const initial = await planMigrationAndSelfEmit(journey, ['--name', 'initial']);
  expect(initial.exitCode, `plan initial: ${initial.stderr}`).toBe(0);
  for (const args of [[], ['--db', other]]) {
    const migrated = await runMigrate(journey, args);
    expect(migrated.exitCode, `migrate ${args.join(' ')}: ${migrated.stderr}`).toBe(0);
  }
  await execute(journey, ACCOUNT_SEED);
  await execute(at(journey, other), ACCOUNT_SEED);
}

withTempDir(({ createTempDir }) => {
  describe('A contract snapshot shared by the databases at one storage (Postgres), db init --db', () => {
    const first = useDevDatabase();
    const second = useDevDatabase();

    it(
      'P1: db init --db at a contract of the same storage keeps the snapshot, so db update still asks',
      async () => {
        const journey = postgresJourney(first.connectionString, createTempDir, 'db update');
        await emit(journey, model('Account'), 'P1.01');
        const created = await dbUpdate(journey, []);
        expect(created.exitCode, `P1.01: ${created.stderr}`).toBe(0);
        await execute(journey, ACCOUNT_SEED);

        await emit(journey, model('Person'), 'P1.02');
        const initialised = await runDbInit(journey, ['--db', second.connectionString, '--json']);
        expect(initialised.exitCode, `P1.03: ${initialised.stderr}`).toBe(0);
        const events = JSON.stringify(initialised.events);
        expect(events, 'P1.03: says it kept the snapshot').toContain(KEPT);
        expect(events, 'P1.03: names the snapshot folder').toMatch(
          /This run kept the contract snapshot in \S*migrations\/snapshots\/[0-9a-f]{64}\/, the previous version of your contract/,
        );

        await expectAsksAboutAccount(journey, first.connectionString, 'P1.04');
        await expectAsksAboutAccount(journey, second.connectionString, 'P1.05');

        const renamed = await dbUpdate(journey, ['--rename', 'Account:Person']);
        expect(renamed.exitCode, `P1.06: ${JSON.stringify(engineError(renamed))}`).toBe(0);
        expect(await accounts(journey), 'P1.07: the rows read as Person').toEqual(ACCOUNT_ROWS);
        const again = await dbUpdate(journey, ['--db', second.connectionString]);
        expect(again.exitCode, 'P1.08: the answer is recorded for the storage').toBe(0);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('A contract snapshot shared by the databases at one storage (Postgres), the delete route', () => {
    const first = useDevDatabase();
    const second = useDevDatabase();

    it(
      'P2: the route migration plan gives for deleting data between contracts of the same storage reaches both databases with no database',
      async () => {
        const journey = postgresJourney(first.connectionString, createTempDir, 'db update');
        const other = at(journey, second.connectionString);
        await startTwoDatabases(journey, second.connectionString);

        await emit(journey, model('Person'), 'P2.01');
        const planned = await runMigrationPlan(journey, ['--name', 'person', '--json']);
        const question = engineError(planned);
        expect(question?.code, `P2.02: ${JSON.stringify(question)}`).toBe('CLI.CONSENT_REQUIRED');
        expectRoute(question?.why, 'P2.02', [
          [
            `migration plan cannot offer to delete the rows of model "Account": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To delete the rows instead:`,
            '1. Delete them by hand in each of those databases.',
            '2. Answer with `--rename Account:Person`. With the rows gone, the rename has the same result as a delete, and the answer counts for all of those databases.',
            'Or, in place of step 2, run `',
          ].join('\n'),
          'db update --delete Account` against one of those databases.',
        ]);

        await execute(journey, 'DELETE FROM "accounts"');
        await execute(other, 'DELETE FROM "accounts"');
        const recorded = await runMigrationPlan(journey, [
          '--name',
          'person',
          '--rename',
          'Account:Person',
          '--json',
        ]);
        expect(recorded.exitCode, `P2.03: ${JSON.stringify(engineError(recorded))}`).toBe(0);

        for (const [url, label] of [
          [first.connectionString, 'P2.04'],
          [second.connectionString, 'P2.05'],
        ] as const) {
          const updated = await dbUpdate(journey, ['--db', url]);
          expect(
            updated.exitCode,
            `${label}: asks nothing ${JSON.stringify(engineError(updated))}`,
          ).toBe(0);
        }
        expect([await accounts(journey), await accounts(other)], 'P2.05: no rows left').toEqual([
          [],
          [],
        ]);

        await expectPlansNothing(journey, 'P2.06');
      },
      timeouts.spinUpPpgDev,
    );
  });
  describe('The same-storage route for an enum value in a required column (Postgres)', () => {
    const db = useDevDatabase();

    it(
      'P3: changing the rows that hold the value, then db update --delete, records the answer',
      async () => {
        const journey = postgresJourney(db.connectionString, createTempDir, 'migration plan');
        await start(
          journey,
          statusContract('CANCELLED'),
          `INSERT INTO "task" (id, status) VALUES (1, 'open'), (2, 'cancelled')`,
          'P3.01',
        );
        await emit(journey, statusContract('VOIDED'), 'P3.02');
        expectRoute(await plannedQuestion(journey, 'P3.03'), 'P3.03', [
          [
            `migration plan cannot offer to delete enum value "Status.CANCELLED": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To stop using "cancelled" instead:`,
            '1. In each of those databases, change "Task.status" by hand in every row that holds "cancelled". Set it to another of the stored values of "Status". "Status.VOIDED" will not do, because it also stores "cancelled".',
            '2. Answer with `--rename Status.CANCELLED:Status.VOIDED`. With no row holding "cancelled", the rename has the same result as a delete, and the answer counts for all of those databases.',
            'Or, in place of step 2, run `',
          ].join('\n'),
          'db update --delete Status.CANCELLED` against one of those databases.',
        ]);

        await execute(journey, `UPDATE "task" SET status = 'open' WHERE status = 'cancelled'`);
        const deleted = await dbUpdate(journey, ['--delete', 'Status.CANCELLED']);
        expect(deleted.exitCode, `P3.04: ${JSON.stringify(engineError(deleted))}`).toBe(0);
        expect(JSON.stringify(deleted.events), 'P3.04: what another database needs').toContain(
          JSON.stringify(
            'Your change needs nothing in the database\'s structure to change, so the databases whose structure already matches your contract share this run\'s answer: db update will not ask this question on any of them again. In each of those databases, change "Task.status" by hand in every row that holds "cancelled". Set it to another of the stored values of "Status". "Status.VOIDED" will not do, because it also stores "cancelled". The database this run changed needs nothing more.',
          ),
        );
        expect(
          await rows(journey, 'SELECT id, status FROM "task" ORDER BY id'),
          'P3.04: the rows keep the values set by hand',
        ).toEqual([
          { id: 1, status: 'open' },
          { id: 2, status: 'open' },
        ]);
        await expectPlansNothing(journey, 'P3.05');
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('The same-storage route for a required field (Postgres)', () => {
    const db = useDevDatabase();

    it(
      'P4: changing the values of the column, then db update --rename, records the answer and keeps them',
      async () => {
        const journey = postgresJourney(db.connectionString, createTempDir, 'migration plan');
        await start(
          journey,
          userContract('nick '),
          `INSERT INTO "users" (id, n) VALUES (1, 'ada'), (2, 'bob')`,
          'P4.01',
        );
        await emit(journey, userContract('alias'), 'P4.02');
        expectRoute(await plannedQuestion(journey, 'P4.03'), 'P4.03', [
          [
            `migration plan cannot offer to delete the values of field "User.nick": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To give "User.alias" values of its own instead:`,
            '1. Set them by hand in each of those databases. Until you do, "User.alias" holds the values of "User.nick".',
            '2. Answer with `--rename User.nick:User.alias`. The answer counts for all of those databases.',
          ].join('\n'),
        ]);
        expect(
          await plannedQuestion(journey, 'P4.03'),
          'P4.03: no --delete is offered',
        ).not.toContain('Deleting deletes them');

        await execute(journey, `UPDATE "users" SET n = 'alias-' || id`);
        const renamed = await dbUpdate(journey, ['--rename', 'User.nick:User.alias']);
        expect(renamed.exitCode, `P4.04: ${JSON.stringify(engineError(renamed))}`).toBe(0);
        expect(
          await rows(journey, 'SELECT id, n FROM "users" ORDER BY id'),
          'P4.04: the column keeps the values set by hand',
        ).toEqual([
          { id: 1, n: 'alias-1' },
          { id: 2, n: 'alias-2' },
        ]);
        await expectPlansNothing(journey, 'P4.05');
      },
      timeouts.spinUpPpgDev,
    );
  });
});
