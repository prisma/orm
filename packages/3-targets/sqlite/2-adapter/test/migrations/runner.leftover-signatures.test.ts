import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import type { SqlitePlanTargetDetails } from '@internal/target-sqlite/planner-target-details';
import { timeouts } from '@repo/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import {
  contract as appContract,
  createMigrationPlan,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  sqliteTargetDescriptor,
  synthEdges,
  type TestDatabase,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

function appPlan(executeSql: readonly string[]) {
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
        target: { id: 'sqlite', details: { objectType: 'table', name: 'user' } },
        precheck: [],
        execute: executeSql.map((sql) => ({ description: 'create user', sql })),
        postcheck: [],
      },
    ],
    providedInvariants: [],
  });
}

describe('SqliteMigrationRunner given leftover signatures', {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;

  afterEach(() => {
    testDb?.cleanup();
  });

  async function runWithLeftover(executeSql: readonly string[]) {
    testDb = await createTestDatabase();
    const { driver } = testDb;
    await familyInstance.initSignature({
      driver,
      space: 'citext',
      destination: { storageHash: 'citext-hash', profileHash: 'p' },
    });
    await familyInstance.initSignature({
      driver,
      space: 'moved',
      destination: { storageHash: 'moved-since', profileHash: 'p' },
    });
    const plan = appPlan(executeSql);
    const result = await sqliteTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      leftoverSignatures: [
        { space: 'citext', storageHash: 'citext-hash' },
        { space: 'moved', storageHash: 'read-before' },
      ],
      perSpaceOptions: [
        {
          space: 'app',
          plan,
          migrationEdges: synthEdges(plan),
          driver,
          destinationContract: appContract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: false,
        },
      ],
    });
    const { rows } = await driver.query<{ space: string }>(
      "SELECT space FROM prisma_signatures WHERE space <> '_prisma' ORDER BY space",
    );
    return { result, spaces: rows.map(({ space }) => space) };
  }

  it('removes each one that still holds the hash read, in the apply, and reports it', async () => {
    const { result, spaces } = await runWithLeftover([
      'CREATE TABLE user (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE)',
      'CREATE INDEX user_email_idx ON user (email)',
    ]);

    expect({
      removed: result.ok ? result.value.removedSignatures : result.failure.message,
      spaces,
    }).toEqual({
      removed: [{ space: 'citext', storageHash: 'citext-hash' }],
      spaces: ['app', 'moved'],
    });
  });

  it('removes none when the apply fails, which rolls back', async () => {
    const { result, spaces } = await runWithLeftover(["SELECT raise(ABORT, 'forced failure')"]);

    expect({ ok: result.ok, spaces }).toEqual({ ok: false, spaces: ['citext', 'moved'] });
  });
});
