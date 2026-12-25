import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { SqlStorage, StorageView } from '@internal/sql-contract/types';
import type { SqlitePlanTargetDetails } from '@internal/target-sqlite/planner-target-details';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf, timeouts } from '@repo/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import {
  contract as appContract,
  createMigrationPlan,
  createTestDatabase,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  sqliteTargetDescriptor,
  synthEdges,
  type TestDatabase,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

const extensionContract: Contract<SqlStorage> = {
  target: 'sqlite',
  targetFamily: 'sql',
  profileHash: profileHash('ext-test'),
  storage: new SqlStorage({
    storageHash: coreHash('ext-contract'),
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: {} },
      }),
    },
  }),
  roots: {},
  domain: applicationDomainOf({ models: {} }),
  requiredCapabilities: [],
  extensions: {},
  meta: {},
};

function withEmptyStorage(base: Contract<SqlStorage>): Contract<SqlStorage> {
  return { ...base, storage: extensionContract.storage };
}

function buildSuccessfulExtensionPlan() {
  return createMigrationPlan<SqlitePlanTargetDetails>({
    targetId: 'sqlite',
    spaceId: 'ext',
    origin: null,
    destination: toPlanContractInfo(extensionContract),
    operations: [
      {
        id: 'ext.create-helper',
        label: 'Create extension helper table',
        operationClass: 'additive',
        target: {
          id: 'sqlite',
          details: { objectType: 'table', name: '_ext_helper' },
        },
        precheck: [],
        execute: [
          {
            description: 'create helper',
            sql: 'CREATE TABLE _ext_helper (id INTEGER PRIMARY KEY)',
          },
        ],
        postcheck: [],
      },
    ],
    providedInvariants: [],
  });
}

function buildFailingExtensionPlan() {
  return createMigrationPlan<SqlitePlanTargetDetails>({
    targetId: 'sqlite',
    spaceId: 'app',
    origin: null,
    destination: toPlanContractInfo(extensionContract),
    operations: [
      {
        id: 'ext.create-helper',
        label: 'Create extension helper table',
        operationClass: 'additive',
        target: {
          id: 'sqlite',
          details: { objectType: 'table', name: '_ext_helper' },
        },
        // Idempotency check passes (postcheck reports the table exists),
        // so we have to fail at execute time. Use SQL that always raises
        // a runtime error.
        precheck: [],
        execute: [
          {
            description: 'always fails',
            sql: "SELECT raise(ABORT, 'forced failure')",
          },
        ],
        postcheck: [],
      },
    ],
    providedInvariants: [],
  });
}

function buildAppPlan() {
  return createMigrationPlan<SqlitePlanTargetDetails>({
    targetId: 'sqlite',
    spaceId: 'app',
    origin: null,
    destination: toPlanContractInfo(appContract),
    operations: [
      {
        id: 'table.user',
        label: 'Create user table',
        operationClass: 'additive',
        target: {
          id: 'sqlite',
          details: { objectType: 'table', name: 'user' },
        },
        precheck: [],
        execute: [
          {
            description: 'create user',
            sql: 'CREATE TABLE user (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE)',
          },
          {
            description: 'create email index',
            sql: 'CREATE INDEX user_email_idx ON user (email)',
          },
        ],
        postcheck: [],
      },
    ],
    providedInvariants: [],
  });
}

describe('SqliteMigrationRunner.execute', {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;

  afterEach(() => {
    testDb?.cleanup();
  });

  it('applies plans for multiple spaces inside one transaction and writes per-space signatures', async () => {
    testDb = await createTestDatabase();
    const { driver } = testDb;
    const runner = sqliteTargetDescriptor.createRunner(familyInstance);

    const result = await runner.execute({
      driver,
      perSpaceOptions: [
        {
          space: 'ext',
          plan: buildSuccessfulExtensionPlan(),
          migrationEdges: synthEdges(buildSuccessfulExtensionPlan()),
          driver,
          destinationContract: extensionContract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: false,
        },
        {
          space: 'app',
          plan: buildAppPlan(),
          migrationEdges: synthEdges(buildAppPlan()),
          driver,
          destinationContract: appContract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: false,
        },
      ],
    });

    if (!result.ok) {
      throw new Error(formatRunnerFailure(result.failure));
    }

    const signatures = await driver.query<{ space: string; core_hash: string }>(
      "SELECT space, core_hash FROM prisma_signatures WHERE space <> '_prisma' ORDER BY space",
    );
    expect(signatures.rows.map((r) => r.space)).toEqual(['app', 'ext']);
    expect(signatures.rows.find((r) => r.space === 'app')!.core_hash).toBe(
      appContract.storage.storageHash,
    );
    expect(signatures.rows.find((r) => r.space === 'ext')!.core_hash).toBe(
      extensionContract.storage.storageHash,
    );

    const userTable = await driver.query<{ cnt: number }>(
      "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name = 'user'",
    );
    expect(userTable.rows[0]!.cnt).toBe(1);

    const helperTable = await driver.query<{ cnt: number }>(
      "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name = '_ext_helper'",
    );
    expect(helperTable.rows[0]!.cnt).toBe(1);
  });

  it('rolls back ALL spaces when any one fails (locks AM4-rollback)', async () => {
    testDb = await createTestDatabase();
    const { driver } = testDb;
    const runner = sqliteTargetDescriptor.createRunner(familyInstance);

    const result = await runner.execute({
      driver,
      perSpaceOptions: [
        {
          // Extension space succeeds first.
          space: 'ext',
          plan: buildSuccessfulExtensionPlan(),
          migrationEdges: synthEdges(buildSuccessfulExtensionPlan()),
          driver,
          destinationContract: extensionContract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: false,
        },
        {
          // App space fails — its raise(ABORT) aborts the outer tx.
          space: 'app',
          plan: buildFailingExtensionPlan(),
          migrationEdges: synthEdges(buildFailingExtensionPlan()),
          driver,
          destinationContract: extensionContract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: false,
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect({
      message: result.failure.message,
      failingSpace: result.failure.meta.failingSpace,
    }).toEqual({
      message: 'Operation ext.create-helper failed during execution: always fails',
      failingSpace: 'app',
    });

    // The first space's helper table must NOT exist (transaction
    // rolled back).
    const helperTable = await driver.query<{ cnt: number }>(
      "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name = '_ext_helper'",
    );
    expect(helperTable.rows[0]!.cnt).toBe(0);

    // No signature rows should exist (the signature table itself may have
    // been created if it survived the rollback through SQLite's
    // BEGIN EXCLUSIVE — but typically also rolls back; either way no
    // rows are expected).
    const signatureExists = await driver.query<{ cnt: number }>(
      "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name = 'prisma_signatures'",
    );
    if (signatureExists.rows[0]!.cnt > 0) {
      const signatureCount = await driver.query<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM prisma_signatures WHERE space <> '_prisma'",
      );
      expect(signatureCount.rows[0]!.cnt).toBe(0);
    }
  });

  it('returns ok with empty results for an empty perSpaceOptions list', async () => {
    testDb = await createTestDatabase();
    const { driver } = testDb;
    const runner = sqliteTargetDescriptor.createRunner(familyInstance);

    const result = await runner.execute({
      driver,
      perSpaceOptions: [],
    });

    if (!result.ok) {
      throw new Error(formatRunnerFailure(result.failure));
    }
    expect(result.value.perSpaceResults).toEqual([]);
  });

  describe('a view that another space breaks', () => {
    const withView = (
      base: Contract<SqlStorage>,
      control: 'external' | 'observed',
    ): Contract<SqlStorage> => ({
      ...base,
      storage: new SqlStorage({
        storageHash: coreHash(`with-view-${control}`),
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
            id: UNBOUND_NAMESPACE_ID,
            entries: {
              table: {},
              view: {
                helped: new StorageView({
                  columns: {
                    id: {
                      dataType: 'sqlite/integer',
                      codecId: 'sqlite/integer@1',
                      nullable: false,
                    },
                  },
                  control,
                }),
              },
            },
          }),
        },
      }),
    });
    const withoutView = withEmptyStorage(appContract);

    /** Runs the extension and then the application, one of which drops the table under the view. */
    async function run(
      ext: { readonly contract: Contract<SqlStorage>; readonly sql: readonly string[] },
      app: { readonly contract: Contract<SqlStorage>; readonly sql: readonly string[] },
      command: 'db migrate' | 'db update' = 'db migrate',
    ) {
      testDb = await createTestDatabase();
      const { driver } = testDb;
      driver.db.exec(
        'CREATE TABLE helper (id integer); CREATE VIEW helped AS SELECT id FROM helper; INSERT INTO helper VALUES (1);',
      );
      const spaceOptions = (space: string, { contract, sql }: typeof ext) => {
        const plan = createMigrationPlan<SqlitePlanTargetDetails>({
          targetId: 'sqlite',
          spaceId: space,
          origin: null,
          destination: toPlanContractInfo(contract),
          operations: sql.map((statement) => ({
            id: statement,
            label: statement,
            operationClass: 'additive',
            target: { id: 'sqlite' },
            precheck: [],
            execute: [{ description: statement, sql: statement }],
            postcheck: [],
          })),
          providedInvariants: [],
        });
        return {
          space,
          plan,
          migrationEdges: synthEdges(plan).map((edge) => ({
            ...edge,
            dirName: space === 'app' && command === 'db update' ? '' : `${space}_1`,
          })),
          driver,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          strictVerification: false,
          frameworkComponents,
        };
      };
      const result = await sqliteTargetDescriptor.createRunner(familyInstance).execute({
        driver,
        perSpaceOptions: [spaceOptions('ext', ext), spaceOptions('app', app)],
      });
      expect(driver.db.prepare('SELECT id FROM helped').all()).toEqual([{ id: 1 }]);
      if (result.ok) throw new Error('expected the run to fail');
      return result.failure;
    }

    const message =
      'The run leaves a view that can\'t be read. "helped": no such table: main.helper.';
    const drop = ['DROP TABLE helper'];

    it('fails for an observed view of the application that an extension breaks', async () => {
      const failure = await run(
        { contract: extensionContract, sql: drop },
        { contract: withView(appContract, 'observed'), sql: [] },
      );

      expect(failure).toMatchObject({
        message,
        meta: {
          failingSpace: 'app',
          blockingObjects: [{ kind: 'view', name: '"helped"' }],
        },
      });
    });

    it('fails for an external one, and names no migration of the application', async () => {
      const failure = await run(
        { contract: extensionContract, sql: drop },
        { contract: withView(appContract, 'external'), sql: [] },
      );

      expect(failure).toMatchObject({ message, meta: { failingSpace: 'app' } });
      expect(failure.why).toContain('has applied the migration that breaks it, change its');
      expect(failure.why).toContain("The migration that breaks it may be an extension's.");
      expect(failure.why).not.toContain('app_1');
    });

    it('names the migration of the application when only that has operations', async () => {
      const failure = await run(
        { contract: extensionContract, sql: [] },
        { contract: withView(appContract, 'external'), sql: drop },
      );

      expect(failure.why).toContain('has applied migration "app_1", change its');
    });

    it.each([
      ['the extension breaks the view in a migration', drop, []],
      ['the application does, beside a migration of the extension', ['SELECT 1'], drop],
      ['the application does, and the extension has no operations', [], drop],
    ])('speaks of no migration to change under db update, where %s', async (_what, ext, app) => {
      const failure = await run(
        { contract: extensionContract, sql: ext },
        { contract: withView(appContract, 'external'), sql: app },
        'db update',
      );

      expect(failure).toMatchObject({ message, meta: { failingSpace: 'app' } });
      expect(failure.why).toContain('Take the view out of the contract source');
      expect(failure.why).not.toContain('migration');
    });

    it('fails for a view of an extension that the application breaks', async () => {
      const failure = await run(
        { contract: withView(extensionContract, 'external'), sql: [] },
        { contract: withoutView, sql: drop },
      );

      expect(failure).toMatchObject({
        message,
        meta: {
          failingSpace: 'ext',
          blockingObjects: [{ kind: 'view', name: '"helped"' }],
        },
      });
    });
  });
});
