/** The step of a view holds one text, which may be several statements: PostgreSQL runs them in the migration's transaction, so a failure of a later one leaves nothing of the earlier ones. It runs on PGlite, and on a real server too where `DATABASE_URL` names one. */
import { rawSql } from '@internal/target-postgres/migration';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  contract,
  createDriver,
  createMigrationPlan,
  createPrismaTables,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  LEDGER_TEST_SPACE_ID,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  synthEdges,
  testTimeout,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

const TEST_DB = 'prisma_8_view_step_realdb';

interface Server {
  readonly url: string;
  close(): Promise<void>;
}

async function pglite(): Promise<Server> {
  const database = await createTestDatabase();
  return { url: database.connectionString, close: () => database.close() };
}

async function onMaintenance(url: string, ...statements: readonly string[]): Promise<void> {
  const driver = await createDriver(url);
  for (const statement of statements) await driver.query(statement);
  await driver.close();
}

async function realServer(maintenance: string): Promise<Server> {
  const drop = `DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`;
  await onMaintenance(maintenance, drop, `CREATE DATABASE ${TEST_DB}`);
  const url = new URL(maintenance);
  url.pathname = `/${TEST_DB}`;
  return { url: url.toString(), close: () => onMaintenance(maintenance, drop) };
}

const maintenance = process.env['DATABASE_URL'];
const servers: readonly (readonly [string, () => Promise<Server>])[] = [
  ['PGlite', pglite],
  ...(maintenance === undefined
    ? []
    : ([['a real server', () => realServer(maintenance)]] as const)),
];

describe.each(servers)('the SQL of a view in one step, on %s', (_name, start) => {
  let server: Server;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    server = await start();
    driver = await createDriver(server.url);
    await createPrismaTables(driver);
    await driver.query('CREATE TABLE "user" (id text PRIMARY KEY, email text NOT NULL)');
  }, testTimeout);

  afterAll(async () => {
    await driver?.close();
    await server?.close();
  }, testTimeout);

  beforeEach(async () => {
    await driver.query('DROP VIEW IF EXISTS emails');
    await driver.query('CREATE VIEW emails AS SELECT id FROM "user"');
  });

  async function applySql(sql: string) {
    const plan = createMigrationPlan({
      targetId: 'postgres',
      spaceId: LEDGER_TEST_SPACE_ID,
      origin: null,
      destination: toPlanContractInfo(contract),
      operations: [
        rawSql({
          id: 'view."public"."emails"',
          label: 'Replace view "emails"',
          operationClass: 'widening',
          target: { id: 'postgres' },
          precheck: [],
          execute: [{ description: 'Replace view "emails"', sql }],
          postcheck: [],
        }),
      ],
      providedInvariants: [],
    });
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: LEDGER_TEST_SPACE_ID,
          plan,
          migrationEdges: synthEdges(plan),
          driver,
          destinationContract: contract,
          policy: { allowedOperationClasses: ['widening'] },
          frameworkComponents,
          strictVerification: false,
        },
      ],
    });
  }

  async function columnsOfView(): Promise<readonly string[]> {
    const { rows } = await driver.query<{ name: string }>(
      "SELECT attname::text AS name FROM pg_attribute WHERE attrelid = 'emails'::regclass AND attnum > 0 ORDER BY attnum",
    );
    return rows.map(({ name }) => name);
  }

  it('leaves nothing behind when the second statement fails', async () => {
    const result = await applySql(
      'DROP VIEW emails; CREATE VIEW emails AS SELECT missing FROM "user"; CREATE VIEW other AS SELECT 1',
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.why).toContain('column "missing" does not exist');
    expect(await columnsOfView()).toEqual(['id']);
  });

  it('runs every statement', async () => {
    const result = await applySql(
      'DROP VIEW emails; CREATE VIEW emails AS SELECT id, email FROM "user"',
    );

    expect(result.ok).toBe(true);
    expect(await columnsOfView()).toEqual(['id', 'email']);
  });

  it('drops views that read each other in one statement, in either order', async () => {
    for (const names of ['emails, ids', 'ids, emails']) {
      await driver.query('DROP VIEW IF EXISTS emails CASCADE');
      await driver.query('CREATE VIEW emails AS SELECT id FROM "user"');
      await driver.query('CREATE VIEW ids AS SELECT id FROM emails');

      const result = await applySql(`DROP VIEW ${names}`);

      expect(result.ok).toBe(true);
    }
  });
});
