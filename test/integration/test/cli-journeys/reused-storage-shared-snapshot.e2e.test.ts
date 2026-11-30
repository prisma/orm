/**
 * The project keeps one contract snapshot per storage, and every database at that storage plans from
 * it (Postgres, two databases at one storage).
 *
 * Journey P1: `db init --db` brings a new database to a contract that renames `Account` to `Person`
 * on the same storage. It answers no question, so it keeps the snapshot of `Account` and says so, and
 * `db update` still asks about `Account` against the database that holds its rows. Journey P2 follows
 * the route `migration plan` gives for deleting `Account`'s data between contracts of the same
 * storage: `db update --delete Account` against one database, and a delete by hand in the other.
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
const KEPT = 'Kept the contract snapshot of this storage';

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
  expect(error?.why, label).toContain('New model "Person" is stored where model "Account" was');
}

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
        expect(JSON.stringify(initialised.events), 'P1.03: says it kept the snapshot').toContain(
          KEPT,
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
      'P2: the route migration plan gives for deleting data between contracts of the same storage reaches both databases',
      async () => {
        const journey = postgresJourney(first.connectionString, createTempDir, 'db update');
        const other = at(journey, second.connectionString);
        await startTwoDatabases(journey, second.connectionString);

        await emit(journey, model('Person'), 'P2.01');
        const planned = await runMigrationPlan(journey, ['--name', 'person', '--json']);
        const question = engineError(planned);
        expect(question?.code, `P2.02: ${JSON.stringify(question)}`).toBe('CLI.CONSENT_REQUIRED');
        expect(question?.why, 'P2.02: the route').toContain('db update --delete Account');
        expect(question?.why, 'P2.02: what the run does').toContain(
          'it runs these operations there, deleting the data of model "Account", and records the answer for every database at this storage',
        );

        const deleted = await dbUpdate(journey, ['--delete', 'Account']);
        expect(deleted.exitCode, `P2.03: ${JSON.stringify(engineError(deleted))}`).toBe(0);
        expect(await accounts(journey), 'P2.03: deleted in the first database').toEqual([]);

        await execute(other, 'DELETE FROM "accounts"');
        const recorded = await dbUpdate(journey, ['--db', second.connectionString]);
        expect(recorded.exitCode, `P2.04: ${JSON.stringify(engineError(recorded))}`).toBe(0);
        expect(await accounts(other), 'P2.04: deleted by hand in the second').toEqual([]);

        const replanned = await runMigrationPlan(journey, ['--name', 'person', '--json']);
        expect(replanned.exitCode, `P2.05: ${JSON.stringify(engineError(replanned))}`).toBe(0);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
