import type { Contract } from '@internal/contract/types';
import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan, INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { diffPostgresSchema } from '../../src/core/migrations/diff-database-schema';
import type { PostgresPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createPostgresMigrationRunner } from '../../src/core/migrations/runner';
import { PostgresContractSerializer } from '../../src/core/postgres-contract-serializer';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { contractWithViewJson } from '../fixtures/contract-with-view';
import namespacedContractJson from '../fixtures/namespaced-contract.json' with { type: 'json' };

const serializer = new PostgresContractSerializer();
const withView: Contract<SqlStorage> = serializer.deserializeContract(contractWithViewJson());
const withoutView: Contract<SqlStorage> = serializer.deserializeContract(namespacedContractJson);

const refusal = expect.objectContaining({
  code: 'CONTRACT.ARGUMENT_INVALID',
  message: expect.stringContaining('the contract declares view "public.customer_totals"'),
  meta: { view: 'customer_totals', namespaceId: 'public' },
});

/** A driver that records every statement it is sent. */
function recordingDriver() {
  const sent: string[] = [];
  const driver: SqlControlDriverInstance<string> = {
    familyId: 'sql',
    targetId: 'postgres',
    query: async (sql: string) => {
      sent.push(sql);
      return { rows: [] };
    },
    close: async () => {},
  };
  return { driver, sent };
}

/** A run that has no operation and only moves the space's signature to `contract`. */
function signatureOnlyRun(
  space: string,
  contract: Contract<SqlStorage>,
  driver: SqlControlDriverInstance<string>,
) {
  return {
    space,
    plan: createMigrationPlan<PostgresPlanTargetDetails>({
      targetId: 'postgres',
      spaceId: space,
      origin: null,
      destination: { storageHash: contract.storage.storageHash, profileHash: contract.profileHash },
      operations: [],
      providedInvariants: [],
    }),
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
  };
}

describe('a contract with a view on PostgreSQL', () => {
  it.each([
    ['the application', { app: withView, ext: withoutView }],
    ['an extension', { app: withoutView, ext: withView }],
  ])(
    'is refused by a run without operations when it is the contract of %s, before anything is sent to the database',
    async (_, { app, ext }) => {
      const { driver, sent } = recordingDriver();
      const runner = createPostgresMigrationRunner({} as SqlControlFamilyInstance);
      await expect(
        runner.execute({
          driver,
          perSpaceOptions: [
            signatureOnlyRun('ext', ext, driver),
            signatureOnlyRun('app', app, driver),
          ],
        }),
      ).rejects.toEqual(refusal);
      expect(sent).toEqual([]);
    },
  );

  it('is refused by the comparison with a database', () => {
    const schema = new PostgresDatabaseSchemaNode({
      namespaces: {},
      roles: [],
      extensions: [],
      existingSchemas: [],
      serverVersionNumber: 160004,
    });
    expect(() =>
      diffPostgresSchema({ contract: withView, schema, frameworkComponents: [] }),
    ).toThrow(refusal);
  });
});
