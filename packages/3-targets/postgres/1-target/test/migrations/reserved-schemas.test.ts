import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import { createMigrationPlan, INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { type SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import type { PostgresPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createPostgresMigrationRunner } from '../../src/core/migrations/runner';
import { PostgresSchema } from '../../src/core/postgres-schema';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { postgresTypeComponents } from '../postgres-type-lookups';

const lowerer: ExecuteRequestLowerer = {
  lower: () => ({ sql: 'check', params: [] }),
  renderColumnDefault: async () => '',
  lowerToExecuteRequest: async () => ({ sql: 'check', params: [] }),
};

function contractDeclaring(namespaceIds: readonly string[]): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('reserved-schemas'),
    storage: new SqlStorage({
      storageHash: coreHash('c'.repeat(64)),
      namespaces: Object.fromEntries(
        namespaceIds.map((id) => [id, new PostgresSchema({ id, entries: { table: {} } })]),
      ),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const emptyDatabase = new PostgresDatabaseSchemaNode({
  namespaces: {},
  roles: [],
  extensions: [],
  existingSchemas: ['public'],
  serverVersionNumber: undefined,
});

function plan(spaceId: string, contract: Contract<SqlStorage>) {
  return createPostgresMigrationPlanner(lowerer).plan({
    contract,
    schema: emptyDatabase,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: postgresTypeComponents,
    spaceId,
    snapshotsImportPath: '../../snapshots',
  });
}

const why =
  'Prisma keeps its own tables in the schema "prisma", and the release candidates of Prisma 8 kept them in "prisma_contract". A project\'s own tables never go in either, so that Prisma\'s tables are never mixed with them. This command has changed none of the project\'s tables. A project that applies migrations decides first, since its planned migrations create the schema: the upgrade instructions at https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app say what to decide. Otherwise, pick a new name for the namespace. If the database already has a schema "<schema>" holding the project\'s tables, first rename that schema to the new name with ALTER SCHEMA "<schema>" RENAME TO <new name>. Then rename the namespace to the new name in the contract source; then run `prisma contract emit`; then run the command again.';

describe('a contract that declares a schema reserved for Prisma’s own tables', () => {
  it('is refused by the planner, which names each such namespace', () => {
    const result = plan(APP_SPACE_ID, contractDeclaring(['public', 'prisma', 'prisma_contract']));

    expect(result).toMatchObject({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
          summary:
            'Namespace "prisma" of this contract is the schema "prisma", which is reserved for Prisma\'s own tables.',
          why,
          location: { namespaceId: 'prisma' },
        },
        {
          kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
          summary:
            'Namespace "prisma_contract" of this contract is the schema "prisma_contract", which is reserved for Prisma\'s own tables.',
          why,
          location: { namespaceId: 'prisma_contract' },
        },
      ],
    });
  });

  it('is planned for the _prisma space, whose contract it is', () => {
    const result = plan(PRISMA_CONTRACT_SPACE_ID, contractDeclaring(['prisma']));

    expect(result.kind).toBe('success');
  });

  it('is refused by the runner before it sends anything but the transaction', async () => {
    const sent: string[] = [];
    const driver: SqlControlDriverInstance<string> = {
      familyId: 'sql',
      targetId: 'postgres',
      query: async <Row = Record<string, unknown>>(sql: string) => {
        sent.push(sql);
        return { rows: [] as Row[] };
      },
      close: async () => {},
    };
    const contract = contractDeclaring(['public', 'prisma']);
    const migrationPlan = createMigrationPlan<PostgresPlanTargetDetails>({
      targetId: 'postgres',
      spaceId: APP_SPACE_ID,
      origin: null,
      destination: { storageHash: contract.storage.storageHash, profileHash: contract.profileHash },
      operations: [],
      providedInvariants: [],
    });
    const runner = createPostgresMigrationRunner({} as SqlControlFamilyInstance);

    await expect(
      runner.execute({
        driver,
        perSpaceOptions: [
          {
            space: APP_SPACE_ID,
            plan: migrationPlan,
            migrationEdges: [
              buildFabricatedMigrationEdge({
                currentSignatureStorageHash: undefined,
                destinationStorageHash: contract.storage.storageHash,
                operationCount: 0,
              }),
            ],
            driver,
            destinationContract: contract,
            policy: INIT_ADDITIVE_POLICY,
            frameworkComponents: [],
          },
        ],
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      message:
        'Namespace "prisma" of this contract is the schema "prisma", which is reserved for Prisma\'s own tables.',
      why,
      meta: { spaceId: APP_SPACE_ID, namespaceId: 'prisma', schema: 'prisma' },
    });
    expect(sent).toEqual(['BEGIN', 'ROLLBACK']);
  });
});
