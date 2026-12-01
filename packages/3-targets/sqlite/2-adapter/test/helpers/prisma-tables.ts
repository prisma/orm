import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import sqliteTargetDescriptor from '@internal/target-sqlite/control';
import { releaseCandidatePrismaTables } from '../migrations/fixtures/release-candidate-prisma-tables';

/** The statements the first migration of the SQLite target's `_prisma` space creates Prisma's own tables with, taken from the migration itself, so these tests use the tables the commands create. */
export const PRISMA_TABLES_SQL = (
  (sqliteTargetDescriptor.contractSpace?.migrations[0]?.ops ??
    []) as readonly SqlMigrationPlanOperation<unknown>[]
)
  .filter((op) => op.id.startsWith('_prisma.create-table.'))
  .flatMap((op) => op.execute.map((step) => step.sql))
  .join(';\n');

if (!PRISMA_TABLES_SQL.includes('CREATE TABLE')) {
  throw new Error("the SQLite target's first migration creates no table");
}

/** A database a release candidate of Prisma 8 set up: its tables, as it created them, and the application's signature. */
export const RELEASE_CANDIDATE_TABLES_SQL = [
  ...releaseCandidatePrismaTables("strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  `INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash") VALUES ('app', 'abc', 'def')`,
].join(';\n');
