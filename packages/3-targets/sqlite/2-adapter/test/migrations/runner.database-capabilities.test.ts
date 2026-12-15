import sqlFamilyDescriptor from '@internal/family-sql/control';
import sqlFamilyPack from '@internal/family-sql/pack';
import {
  INIT_ADDITIVE_POLICY,
  VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
} from '@internal/family-sql/test';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { buildBoundContract } from '@internal/sql-contract-ts/contract-builder';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { createSqliteControlTargetDescriptor } from '@internal/target-sqlite/control';
import { sqliteDataTypes } from '@internal/target-sqlite/data-types';
import sqlitePack from '@internal/target-sqlite/pack';
import { sqliteCapabilitiesByVersion } from '@internal/target-sqlite/server-version';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { timeouts } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import sqliteAdapterDescriptor from '../../src/exports/control';
import {
  contract,
  createTestDatabase,
  emptySchema,
  expectNoSignatureOrLedgerWrites,
  sqliteDriverDescriptor,
  synthEdges,
  type TestDatabase,
} from './fixtures/runner-fixtures';

const contractRequiringAnUnknownCapability = buildBoundContract(
  sqlFamilyPack,
  sqlitePack,
  {
    codecLookup: createSqliteBuiltinCodecLookup(),
    dataTypeLookup: createDataTypeLookup(sqliteDataTypes),
    createNamespace: sqliteCreateNamespace,
    requiredCapabilities: ['db.notAThing'],
  },
  () => ({}),
);

const newerThanAnySqlite: CapabilitiesByVersion = { '99.0': sqliteCapabilitiesByVersion['3.38'] };

function componentsWith(table: CapabilitiesByVersion) {
  const target = createSqliteControlTargetDescriptor(table);
  const stack = createControlStack({
    family: sqlFamilyDescriptor,
    target,
    adapter: sqliteAdapterDescriptor,
    driver: sqliteDriverDescriptor,
    extensions: [],
  });
  return {
    target,
    familyInstance: sqlFamilyDescriptor.create(stack),
    controlAdapter: sqliteAdapterDescriptor.create(stack),
    frameworkComponents: [target, sqliteAdapterDescriptor, sqliteDriverDescriptor] as const,
  };
}

describe('SQLite and a contract its library does not provide for', {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;
  let library: string;

  beforeEach(async () => {
    testDb = await createTestDatabase();
    const row = testDb.driver.db.prepare('SELECT sqlite_version() AS version').get();
    library = String(row?.['version']);
  });

  afterEach(() => {
    testDb.cleanup();
  });

  it('db migrate refuses a library older than the first supported version, before any change', async () => {
    const { target, familyInstance, controlAdapter, frameworkComponents } =
      componentsWith(newerThanAnySqlite);
    const planned = target.createPlanner(controlAdapter).plan({
      contract,
      schema: emptySchema,
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (planned.kind !== 'success') throw new Error('expected planner success');

    const result = await target.createRunner(familyInstance).execute({
      driver: testDb.driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned.plan,
          migrationEdges: synthEdges(planned.plan),
          driver: testDb.driver,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
        },
      ],
    });

    const failure = result.assertNotOk();
    expect({
      code: failure.code,
      message: failure.message,
      databaseUnchanged: failure.meta.databaseUnchanged,
      databaseCapabilitiesNotProvided: failure.meta.databaseCapabilitiesNotProvided,
    }).toEqual({
      code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
      message: `This release of Prisma requires SQLite 99.0 or later. This database runs SQLite ${library}. Upgrade the database to SQLite 99.0 or later.`,
      databaseUnchanged: true,
      databaseCapabilitiesNotProvided: {
        database: 'SQLite',
        findings: [
          { kind: 'older-than-supported', databaseVersion: library, oldestSupported: '99.0' },
        ],
      },
    });
    const userTable = testDb.driver.db
      .prepare("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = 'user'")
      .get();
    expect(userTable?.['cnt']).toBe(0);
    await expectNoSignatureOrLedgerWrites(testDb.driver);
  });

  it('db sign refuses the same library, from the version introspection records', async () => {
    const { familyInstance, controlAdapter, frameworkComponents } =
      componentsWith(newerThanAnySqlite);
    const schema = await controlAdapter.introspect(testDb.driver);

    const result = familyInstance.verifySchema({
      contract,
      schema,
      strict: false,
      frameworkComponents,
    });

    expect({ ok: result.ok, code: result.code, summary: result.summary }).toEqual({
      ok: false,
      code: VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
      summary: `This release of Prisma requires SQLite 99.0 or later. This database runs SQLite ${library}. Upgrade the database to SQLite 99.0 or later.`,
    });
  });

  it('db sign names a capability no SQLite version provides', async () => {
    const { familyInstance, controlAdapter, frameworkComponents } = componentsWith(
      sqliteCapabilitiesByVersion,
    );
    const schema = await controlAdapter.introspect(testDb.driver);

    const result = familyInstance.verifySchema({
      contract: contractRequiringAnUnknownCapability,
      schema,
      strict: false,
      frameworkComponents,
    });

    expect({ ok: result.ok, code: result.code, summary: result.summary }).toEqual({
      ok: false,
      code: VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
      summary:
        "Your contract requires unrecognized database capabilities (db.notAThing). They are not provided by any known SQLite version. Remove them from your contract's required capabilities.",
    });
  });
});
