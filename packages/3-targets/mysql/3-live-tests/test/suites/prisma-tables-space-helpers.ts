import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import type { LiveTargetId } from '#live-types';
import { RELEASE_CANDIDATE_TABLES } from '../fixtures/release-candidate-prisma-tables';
import type { LiveServer } from '../live-server';

export type Driver = SqlControlDriverInstance<LiveTargetId>;

export const MIGRATE_ONLY = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-with-consent',
  },
};

export async function rows(
  driver: Driver,
  sql: string,
): Promise<readonly Record<string, unknown>[]> {
  return (await driver.query<Record<string, unknown>>(sql)).rows;
}

/** Text in code point order, as the tests expect it, whatever order the server's collation gives. */
function sorted<T>(items: readonly T[], key: (item: T) => string): readonly T[] {
  return [...items].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(x) - Number(y);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

export async function tables(driver: Driver): Promise<readonly string[]> {
  const names = (
    await rows(
      driver,
      'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
    )
  ).map((row) => String(row['name']));
  return sorted(names, (name) => name);
}

/** What the database holds, every row of every table read through raw SQL, so a test can tell whether a run changed anything. */
export async function contents(driver: Driver) {
  const names = await tables(driver);
  const read = async (table: string) =>
    names.includes(table)
      ? sorted(await rows(driver, `SELECT * FROM \`${table}\``), (row) =>
          String(Object.values(row)[0]),
        )
      : undefined;
  return {
    tables: names,
    signatures: await read('prisma_signatures'),
    config: await read('prisma_config'),
    ledger: await read('prisma_ledger'),
    all: await Promise.all(names.map(read)),
  };
}

/** The release candidates' tables, as a database they signed and migrated: the application's row with its policies, an extension's row, and a ledger row for each. */
export async function createReleaseCandidateTables(
  driver: Driver,
  appMeta: string = JSON.stringify({ policies: MIGRATE_ONLY }),
): Promise<void> {
  for (const statement of RELEASE_CANDIDATE_TABLES) await driver.query(statement);
  await driver.query(
    "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash, updated_at, meta, invariants) VALUES ('app', 'app-core', 'app-profile', '2026-11-01 10:00:00.123', ?, '[\"app-inv\"]')",
    [appMeta],
  );
  await driver.query(
    "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash, updated_at) VALUES ('ext', 'ext-core', 'ext-profile', '2026-11-01 09:00:00.000')",
  );
  await driver.query(
    "INSERT INTO `_prisma_ledger` (id, created_at, space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations) VALUES (3, '2026-11-01 09:00:00.000', 'ext', '001_ext', 'ext-mig', NULL, 'ext-core', '[]'), (7, '2026-11-01 10:00:00.123', 'app', '001_app', 'app-mig', NULL, 'app-core', '[{\"id\":\"op\"}]')",
  );
}

/** Runs `fn` on a fresh database of `server`, through a control driver. */
export async function withDatabase(
  server: LiveServer,
  fn: (driver: Driver) => Promise<void>,
): Promise<void> {
  await withMysqlDatabase(async ({ url }) => {
    const driver = await server.controlDriver.create(url);
    try {
      await fn(driver);
    } finally {
      await driver.close();
    }
  }, server.urlVariable);
}

/** Applies the `_prisma` space, expecting it to fail, and whether the database is as it was. */
export async function stopsChangingNothing(server: LiveServer, driver: Driver) {
  const before = await contents(driver);
  const result = await server.applyPrismaContractSpace(driver);
  return {
    failure: result.ok ? undefined : result.failure,
    unchanged: JSON.stringify(await contents(driver)) === JSON.stringify(before),
  };
}

/** Runs the first migration's statements in its order, as a run that stops after `steps` statements of operation `stopAt` leaves the database, checks included, which run nothing. */
export async function runFirstMigrationUntil(
  server: LiveServer,
  driver: Driver,
  stops: readonly (readonly [operationId: string, steps: number])[],
): Promise<void> {
  const [migration] = server.prismaContractSpace.migrations;
  const operations = (migration?.ops ?? []) as readonly SqlMigrationPlanOperation<unknown>[];
  for (const [operationId, steps] of stops) {
    const operation = operations.find((op) => op.id === operationId);
    if (operation === undefined) throw new Error(`No operation ${operationId}`);
    for (const step of operation.execute.slice(0, steps)) await driver.query(step.sql);
  }
}

export const CREATE_TABLES = [
  ['_prisma.create-table.prisma_signatures', 1],
  ['_prisma.create-table.prisma_config', 1],
  ['_prisma.create-table.prisma_ledger', 1],
] as const;

/** The application's records as the adapter reads them, whatever else the database holds. */
export async function applicationRecords(server: LiveServer, driver: Driver) {
  const adapter = server.controlAdapter();
  return {
    signature: (await adapter.readSignature(driver, 'app'))?.storageHash,
    spaces: [...(await adapter.readAllSignatures(driver)).keys()].sort(),
    ledger: (await adapter.readLedger(driver, 'app')).map((entry) => entry.migrationName),
    policies: (await adapter.readDatabaseConfig(driver)).policies,
  };
}
