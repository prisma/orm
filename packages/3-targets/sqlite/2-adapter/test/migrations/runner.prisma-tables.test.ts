import { type Contract, coreHash, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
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
        why: `${RESERVED_TABLES} If the contract a database is at maps a model to table "${table}", ${THROUGH_MIGRATION}. Otherwise, ${REMAP}; if a database has a table "${table}" that the application created itself, ${byHand(table)}.`,
      });
    },
  );

  it('lets the _prisma space declare its own tables', async () => {
    testDb = await createTestDatabase();

    const result = await run(contractWithTable('prisma_config'), PRISMA_CONTRACT_SPACE_ID);

    expect(result.ok).toBe(true);
  });
});

const RESERVED_TABLES =
  "Prisma keeps its own records in the tables prisma_signatures, prisma_config, prisma_ledger, and the release candidates of Prisma 8 kept them in _prisma_marker and _prisma_ledger. A project's own table never takes one of these names, in any letter case, so that Prisma's tables are never mixed with it. This command has changed none of the project's tables.";
const THROUGH_MIGRATION =
  'rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app say, and not by hand, which would leave the contract signature at a table that no longer exists; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand';
const REMAP =
  'map the model to another table name in the contract, emit the contract, and run the command again';
const byHand = (table: string) =>
  `rename it by hand first, with ALTER TABLE "${table}" RENAME TO <new name>`;

describe("SqliteMigrationPlanner and Prisma's own tables", () => {
  function conflicts(fromContract: Contract<SqlStorage> | null) {
    const planned = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
      contract: contractWithTable('prisma_ledger'),
      schema: emptySchema,
      policy: INIT_ADDITIVE_POLICY,
      fromContract,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    return planned.kind === 'failure' ? planned.conflicts : [];
  }

  it('refuses a contract that declares a table Prisma keeps its own records in', () => {
    expect(conflicts(null)).toEqual([
      {
        kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        summary:
          'Table "prisma_ledger" of this contract takes a name reserved for Prisma\'s own tables.',
        why: `${RESERVED_TABLES} If the contract a database is at maps a model to table "prisma_ledger", ${THROUGH_MIGRATION}. Otherwise, ${REMAP}; if a database has a table "prisma_ledger" that the application created itself, ${byHand('prisma_ledger')}.`,
        location: { entityKind: 'table', entityName: 'prisma_ledger' },
      },
    ]);
  });

  it('sends a table the starting contract already maps, in any letter case, through a migration with the earlier release', () => {
    expect(conflicts(contractWithTable('Prisma_Ledger'))[0]?.why).toBe(
      `${RESERVED_TABLES} The contract the plan starts from already maps a model to table "prisma_ledger", so a database may hold the project's rows there: ${THROUGH_MIGRATION}.`,
    );
  });

  it('lets a table the starting contract does not map be renamed by hand', () => {
    expect(conflicts(contractWithTable('orders'))[0]?.why).toBe(
      `${RESERVED_TABLES} The contract the plan starts from maps no model to table "prisma_ledger", so ${REMAP}. If a database has a table "prisma_ledger" that the application created itself, ${byHand('prisma_ledger')}.`,
    );
  });
});
