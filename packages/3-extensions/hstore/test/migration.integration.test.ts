/**
 * The hstore columns and GIN and GiST indexes through the path `migration plan` and `db migrate` take: the planner writes the operations under the additive policy of a new migration, and the runner applies them as a migration edge and verifies the schema after it. A second plan from the same contract is empty.
 */

import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import hstoreDescriptor from '../src/exports/control';
import { contract } from './fixtures/contract';

const controlStack = createControlStack({
  family: sqlFamilyDescriptor,
  target: postgresTargetDescriptor,
  adapter: postgresAdapterDescriptor,
  driver: postgresDriverDescriptor,
  extensions: [hstoreDescriptor],
});
const familyInstance = sqlFamilyDescriptor.create(controlStack);
const controlAdapter = postgresAdapterDescriptor.create(controlStack);
const frameworkComponents = [
  postgresTargetDescriptor,
  postgresAdapterDescriptor,
  postgresDriverDescriptor,
  hstoreDescriptor,
] as const;

describe('the hstore columns and GIN and GiST indexes through a planned migration', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: Awaited<ReturnType<typeof postgresDriverDescriptor.create>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    driver = await postgresDriverDescriptor.create(database.connectionString);
    const prismaTables = await applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace: postgresTargetDescriptor.contractSpace!,
      driver,
      familyInstance,
      migrations: postgresTargetDescriptor.migrations,
      frameworkComponents,
    });
    if (!prismaTables.ok) expect.unreachable(JSON.stringify(prismaTables.failure, null, 2));
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await driver?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function plan() {
    const result = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract,
      schema: await familyInstance.introspect({ driver, contract }),
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') expect.unreachable(JSON.stringify(result, null, 2));
    return result.plan;
  }

  it('creates the extension, the table and the GIN and GiST indexes, and plans nothing more', async () => {
    const planned = await plan();
    const applied = await postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned,
          migrationEdges: [
            buildFabricatedMigrationEdge({
              currentSignatureStorageHash: planned.origin?.storageHash,
              destinationStorageHash: planned.destination.storageHash,
              operationCount: planned.operations.length,
            }),
          ],
          driver,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: true,
        },
      ],
    });
    if (!applied.ok) expect.unreachable(JSON.stringify(applied.failure, null, 2));
    const { rows } = await driver.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE tablename = 'product' AND indexname <> 'product_pkey' ORDER BY indexname",
    );

    expect({
      indexes: rows.map((row) => row.indexdef),
      replanned: (await plan()).operations,
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?product_attributes_[0-9a-f]{8}"? ON public\.product USING gin \(attributes\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?product_overrides_[0-9a-f]{8}"? ON public\.product USING gist \(overrides\)$/,
        ),
      ],
      replanned: [],
    });
  });
});
