import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import type { Contract } from '@internal/contract/types';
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
import type { SqlStorage } from '@internal/sql-contract/types';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import pgvectorDescriptor from '../../src/exports/control';

export const controlStack = createControlStack({
  family: sqlFamilyDescriptor,
  target: postgresTargetDescriptor,
  adapter: postgresAdapterDescriptor,
  driver: postgresDriverDescriptor,
  extensions: [pgvectorDescriptor],
});
export const familyInstance = sqlFamilyDescriptor.create(controlStack);
const controlAdapter = postgresAdapterDescriptor.create(controlStack);
export const frameworkComponents = [
  postgresTargetDescriptor,
  postgresAdapterDescriptor,
  postgresDriverDescriptor,
  pgvectorDescriptor,
] as const;

export type ControlDriver = Awaited<ReturnType<typeof postgresDriverDescriptor.create>>;

/** Connects to the database and empties it down to Prisma's own tables, with no `vector` extension installed. */
export async function connectToEmptyDatabase(connectionString: string): Promise<ControlDriver> {
  const driver = await postgresDriverDescriptor.create(connectionString);
  await driver.query('drop extension if exists vector cascade');
  await driver.query('drop schema if exists public cascade');
  await driver.query('drop schema if exists prisma_contract cascade');
  await driver.query('drop schema if exists prisma cascade');
  await driver.query('create schema public');
  const prismaTables = await applyInstalledContractSpace({
    spaceId: PRISMA_CONTRACT_SPACE_ID,
    contractSpace: postgresTargetDescriptor.contractSpace!,
    driver,
    familyInstance,
    migrations: postgresTargetDescriptor.migrations,
    frameworkComponents,
  });
  if (!prismaTables.ok) {
    throw new Error(`Prisma's own tables: ${JSON.stringify(prismaTables.failure, null, 2)}`);
  }
  return driver;
}

/** Plans and applies contracts against one database, as `db init` and `db update` do. */
export function migrations(driver: ControlDriver) {
  async function plan(contract: Contract<SqlStorage>, policy = INIT_ADDITIVE_POLICY) {
    const result = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract,
      schema: await familyInstance.introspect({ driver, contract }),
      policy,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') {
      throw new Error(`planner failed: ${JSON.stringify(result, null, 2)}`);
    }
    return result.plan;
  }

  async function operationIds(
    contract: Contract<SqlStorage>,
    policy = INIT_ADDITIVE_POLICY,
  ): Promise<readonly string[]> {
    const planned = await plan(contract, policy);
    return (await Promise.all(planned.operations)).map((operation) => operation.id);
  }

  /** Plans the contract against the database and applies it; the runner verifies the schema after it. */
  async function apply(
    contract: Contract<SqlStorage>,
    policy = INIT_ADDITIVE_POLICY,
    strictVerification = true,
  ) {
    const planned = await plan(contract, policy);
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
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
          policy,
          frameworkComponents,
          strictVerification,
        },
      ],
    });
  }

  async function applyOrThrow(contract: Contract<SqlStorage>, policy = INIT_ADDITIVE_POLICY) {
    const result = await apply(contract, policy);
    if (!result.ok) throw new Error(`runner failed: ${JSON.stringify(result.failure, null, 2)}`);
  }

  return { plan, operationIds, apply, applyOrThrow };
}

/** The indexes the plan of a query uses with sequential scans off, set with `SET LOCAL` in a transaction that is rolled back, so the setting does not outlive the query. PGlite's planner prefers a sequential scan over a few hundred rows, so this shows whether an index can serve the query. */
export async function indexesUsedWithoutSeqScan(
  driver: ControlDriver,
  query: { readonly sql: string; readonly params: readonly unknown[] },
): Promise<readonly string[]> {
  await driver.query('BEGIN');
  try {
    await driver.query('SET LOCAL enable_seqscan = off');
    const explained = await driver.query<{ 'QUERY PLAN': unknown }>(
      `EXPLAIN (FORMAT JSON) ${query.sql}`,
      query.params.map((param) => (Array.isArray(param) ? JSON.stringify(param) : param)),
    );
    return indexNames(explained.rows[0]?.['QUERY PLAN']);
  } finally {
    await driver.query('ROLLBACK');
  }
}

/** Every `Index Name` anywhere in an EXPLAIN plan tree. */
export function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}
