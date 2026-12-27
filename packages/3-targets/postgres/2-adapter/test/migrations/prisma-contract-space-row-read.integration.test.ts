import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import type { NextAction } from '@internal/utils/structured-error';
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
    (error: { code?: string; nextActions?: readonly NextAction[] }) => ({
      failed: error.code,
      nextActions: error.nextActions,
    }),
  );

const refusedConfig = (advice: string) => ({
  failed: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
  nextActions: [{ kind: 'user-choice', label: advice }],
});

/**
 * A later major of Prisma may add to `prisma.signatures` and reshape or drop everything else of Prisma's own tables. Every release of Prisma 8 must still recognise the Prisma contract space's own row, so it reads that row through `space`, `core_hash`, `profile_hash` and `invariants` alone.
 */
describe("reading the Prisma contract space's own row from a database a later release changed", {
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
    const record = await controlAdapter.readSignature(driver, PRISMA_CONTRACT_SPACE_ID);

    expect(record).toMatchObject({ storageHash: headHash, invariants: [] });
  });

  it('finds the row among every signature, and reads the database as recording no policies', {
    timeout: testTimeout,
  }, async () => {
    const signatures = await controlAdapter.readAllSignatures(driver);

    expect({
      spaces: [...signatures.keys()].sort(),
      prisma: signatures.get(PRISMA_CONTRACT_SPACE_ID)?.storageHash,
      config: await controlAdapter.readDatabaseConfig(driver),
    }).toEqual({
      spaces: [PRISMA_CONTRACT_SPACE_ID, APP_SPACE_ID].sort(),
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
      all: [PRISMA_CONTRACT_SPACE_ID, APP_SPACE_ID].sort(),
      config: refusedConfig(
        'Grant the role that runs this command SELECT on the table prisma.config, or run the command as a role that has it.',
      ),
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
    }).toEqual({
      visibleRows: 0,
      app: 'app-hash',
      config: refusedConfig(
        "Run the command as a role that row-level security does not apply to on the table prisma.config, such as the table's owner, or disable row-level security on that table.",
      ),
    });
  });
});

describe('reading the applied migrations as a role that may read prisma.signatures and not prisma.ledger', {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
    await createPrismaTables(driver);
    await driver.query('create role ledger_hidden nologin');
    await driver.query('grant usage on schema prisma to ledger_hidden');
    await driver.query('grant select on prisma.signatures to ledger_hidden');
    await driver.query('set role ledger_hidden');
  }, testTimeout);

  afterAll(async () => {
    await driver.query('reset role');
    await driver.close();
    await database.close();
  }, testTimeout);

  it('fails, naming prisma.ledger and the grant, rather than reading no migrations', {
    timeout: testTimeout,
  }, async () => {
    await expect(controlAdapter.readLedger(driver)).rejects.toMatchObject({
      code: 'CONTRACT.LEDGER_READ_FAILED',
      message: 'Could not read the ledger of applied migrations',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Grant the role that runs this command SELECT on the table prisma.ledger, or run the command as a role that has it.',
        },
      ],
    });
  });
});

describe("reading the signature as a role with no privilege on a release candidate's tables", {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
    await driver.query('create schema prisma_contract');
    await driver.query('create table prisma_contract.marker (space text primary key)');
    await driver.query('create role release_candidate_hidden nologin');
    await driver.query('set role release_candidate_hidden');
  }, testTimeout);

  afterAll(async () => {
    await driver.query('reset role');
    await driver.close();
    await database.close();
  }, testTimeout);

  it('finds the tables of an earlier release rather than a database with no signature', {
    timeout: testTimeout,
  }, async () => {
    expect(await outcome(() => controlAdapter.readSignature(driver, APP_SPACE_ID))).toEqual({
      failed: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'In a project that applies migrations, run `{bin} db migrate` with the --db and --config that you gave, if any; it brings the records Prisma keeps for itself up to date before it does its usual work',
        },
        {
          kind: 'user-choice',
          label:
            'In a project that changes its database with db update, run `{bin} db update` with the --db and --config that you gave, if any; it brings the records Prisma keeps for itself up to date before it does its usual work',
        },
        {
          kind: 'user-choice',
          label:
            'In a project that only signs its database, run `{bin} db sign` with the --db and --config that you gave, if any; it brings the records Prisma keeps for itself up to date before it does its usual work',
        },
      ],
    });
  });
});
