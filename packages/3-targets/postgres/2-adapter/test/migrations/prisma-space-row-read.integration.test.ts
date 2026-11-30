import { APP_SPACE_ID, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createPrismaTables,
  createTestDatabase,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  testTimeout,
} from './fixtures/runner-fixtures';

const headHash = postgresTargetDescriptor.contractSpace?.headRef.hash;

const outcome = async (read: () => Promise<unknown>) =>
  read().then(
    (value) => ({ read: value }),
    (error: { code?: string; fix?: string }) => ({ failed: error.code, fix: error.fix }),
  );

const refusedConfig = {
  failed: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
  fix: expect.stringContaining('prisma.config'),
};

/**
 * A later major of Prisma may add to `prisma.signatures` and reshape or drop everything else of Prisma's own tables. Every release of Prisma 8 must still recognise the Prisma space's own row, so it reads that row through `space`, `core_hash`, `profile_hash` and `invariants` alone.
 */
describe("reading the Prisma space's own row from a database a later release changed", {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
  }, testTimeout);

  afterAll(async () => {
    await driver.close();
    await database.close();
  }, testTimeout);

  beforeEach(async () => {
    await driver.query('drop schema if exists prisma cascade');
    await createPrismaTables(driver);
    await driver.query(
      `insert into prisma.signatures (space, core_hash, profile_hash, invariants)
       values ('app', 'app-hash', 'app-profile', '{}')`,
    );
    await driver.query('alter table prisma.signatures drop column signed_at');
    await driver.query('drop table prisma.config');
  }, testTimeout);

  it('finds the row by itself', { timeout: testTimeout }, async () => {
    const record = await controlAdapter.readSignature(driver, PRISMA_SPACE_ID);

    expect(record).toMatchObject({ storageHash: headHash, invariants: [] });
  });

  it('finds the row among every signature, and reads the database as recording no policies', {
    timeout: testTimeout,
  }, async () => {
    const signatures = await controlAdapter.readAllSignatures(driver);

    expect({
      spaces: [...signatures.keys()].sort(),
      prisma: signatures.get(PRISMA_SPACE_ID)?.storageHash,
      config: await controlAdapter.readDatabaseConfig(driver),
    }).toEqual({
      spaces: [PRISMA_SPACE_ID, APP_SPACE_ID].sort(),
      prisma: headHash,
      config: { policies: undefined },
    });
  });
});

describe('reading the policies as a role that may read prisma.signatures and not prisma.config', {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
    await createPrismaTables(driver);
    await driver.query(
      `insert into prisma.signatures (space, core_hash, profile_hash, invariants)
       values ('app', 'app-hash', 'app-profile', '{}')`,
    );
    await driver.query(`insert into prisma.config (policies) values ('{"change": ["migrate"]}')`);
    await driver.query('create role signatures_only nologin');
    await driver.query('grant usage on schema prisma to signatures_only');
    await driver.query('grant select on prisma.signatures to signatures_only');
    await driver.query('set role signatures_only');
  }, testTimeout);

  afterAll(async () => {
    await driver.query('reset role');
    await driver.close();
    await database.close();
  }, testTimeout);

  it('reads every signature, and fails to read the policies rather than reading the defaults', {
    timeout: testTimeout,
  }, async () => {
    expect({
      app: (await controlAdapter.readSignature(driver, APP_SPACE_ID))?.storageHash,
      all: [...(await controlAdapter.readAllSignatures(driver)).keys()].sort(),
      config: await outcome(() => controlAdapter.readDatabaseConfig(driver)),
    }).toEqual({
      app: 'app-hash',
      all: [PRISMA_SPACE_ID, APP_SPACE_ID].sort(),
      config: refusedConfig,
    });
  });
});

describe('reading the policies as a role that row-level security on prisma.config hides the row from', {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
    await createPrismaTables(driver);
    await driver.query(
      `insert into prisma.signatures (space, core_hash, profile_hash, invariants)
       values ('app', 'app-hash', 'app-profile', '{}')`,
    );
    await driver.query(`insert into prisma.config (policies) values ('{"change": ["migrate"]}')`);
    await driver.query('alter table prisma.config enable row level security');
    await driver.query('create role hidden_config nologin');
    await driver.query('grant usage on schema prisma to hidden_config');
    await driver.query('grant select on prisma.signatures, prisma.config to hidden_config');
    await driver.query('set role hidden_config');
  }, testTimeout);

  afterAll(async () => {
    await driver.query('reset role');
    await driver.close();
    await database.close();
  }, testTimeout);

  it('reads the signatures, and fails to read the policies rather than reading the defaults', {
    timeout: testTimeout,
  }, async () => {
    expect({
      visibleRows: (await driver.query('select * from prisma.config')).rows.length,
      app: (await controlAdapter.readSignature(driver, APP_SPACE_ID))?.storageHash,
      config: await outcome(() => controlAdapter.readDatabaseConfig(driver)),
    }).toEqual({ visibleRows: 0, app: 'app-hash', config: refusedConfig });
  });
});
