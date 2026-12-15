import { type Contract, coreHash } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/control';
import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage } from '@internal/sql-contract/types';
import type { SqlitePlanTargetDetails } from '@internal/target-sqlite/planner-target-details';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { timeouts } from '@repo/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import {
  contract,
  controlAdapter,
  createMigrationPlan,
  createTestDatabase,
  emptySchema,
  familyInstance,
  frameworkComponents,
  sqliteTargetDescriptor,
  synthEdges,
  type TestDatabase,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

/** The fixture's contract with its one table named `table`. */
function contractWithTable(table: string): Contract<SqlStorage> {
  const namespace = contract.storage.namespaces[UNBOUND_NAMESPACE_ID]!;
  return {
    ...contract,
    storage: new SqlStorage({
      storageHash: coreHash(`contract-${table}`),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: { table: { [table]: namespace.entries.table!['user']! } },
        }),
      },
    }),
  };
}

function emptyPlan(destination: Contract<SqlStorage>, spaceId: string = APP_SPACE_ID) {
  return createMigrationPlan<SqlitePlanTargetDetails>({
    targetId: 'sqlite',
    spaceId,
    origin: null,
    destination: toPlanContractInfo(destination),
    operations: [],
    providedInvariants: [],
  });
}

describe("SqliteMigrationRunner and Prisma's own tables", {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;

  afterEach(() => {
    testDb?.cleanup();
  });

  function run(destination: Contract<SqlStorage>, spaceId: string = APP_SPACE_ID) {
    const plan = emptyPlan(destination, spaceId);
    return sqliteTargetDescriptor.createRunner(familyInstance).execute({
      driver: testDb.driver,
      perSpaceOptions: [
        {
          space: spaceId,
          plan,
          migrationEdges: synthEdges(plan),
          driver: testDb.driver,
          destinationContract: destination,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: false,
        },
      ],
    });
  }

  it("refuses to apply a space before Prisma's own tables exist, naming each missing table", async () => {
    testDb = await createTestDatabase({ prismaTables: false });

    const result = await run(contract);

    expect({
      failure: result.ok ? undefined : result.failure,
      tables: testDb.driver.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all(),
    }).toEqual({
      failure: expect.objectContaining({
        code: 'MIGRATION.PRISMA_TABLES_MISSING',
        message:
          "Prisma's own tables are missing from this database: prisma_signatures, prisma_config and prisma_ledger do not exist.",
      }),
      tables: [],
    });
  });

  it.each(['prisma_config', 'Prisma_Signatures', '_prisma_marker'])(
    'refuses a contract of a space other than _prisma that declares the table %s',
    async (table) => {
      testDb = await createTestDatabase();

      await expect(run(contractWithTable(table))).rejects.toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        message: `Table "${table}" of this contract takes a name reserved for Prisma's own tables.`,
        why: expect.stringMatching(
          /changed none of the project's \w+\. If the contract a database is at maps a model to \w+ ".+", rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at https:.*, and not by hand.*Otherwise, map the model.*that the application created itself, rename it by hand first/,
        ),
      });
    },
  );

  it('lets the _prisma space declare its own tables', async () => {
    testDb = await createTestDatabase();

    const result = await run(contractWithTable('prisma_config'), PRISMA_CONTRACT_SPACE_ID);

    expect(result.ok).toBe(true);
  });
});

describe("SqliteMigrationPlanner and Prisma's own tables", () => {
  it('refuses a contract that declares a table Prisma keeps its own records in', () => {
    const planned = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
      contract: contractWithTable('prisma_ledger'),
      schema: emptySchema,
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });

    expect(planned).toMatchObject({
      kind: 'failure',
      conflicts: [
        {
          kind: 'unsupportedOperation',
          summary:
            'Table "prisma_ledger" of this contract takes a name reserved for Prisma\'s own tables.',
          location: { entityKind: 'table', entityName: 'prisma_ledger' },
        },
      ],
    });
  });
});
