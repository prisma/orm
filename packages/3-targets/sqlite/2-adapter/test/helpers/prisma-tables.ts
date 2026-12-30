import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import sqliteTargetDescriptor from '@internal/target-sqlite/control';
import { releaseCandidatePrismaTables } from '../migrations/fixtures/release-candidate-prisma-tables';

const migrations = sqliteTargetDescriptor.contractSpace?.migrations ?? [];
if (migrations.length === 0 || migrations.slice(1).some((migration) => migration.ops.length > 0)) {
  throw new Error(
    "PRISMA_TABLES_SQL reads only the first migration of the SQLite target's _prisma space; once a later one has operations, apply the space instead, as createPrismaTables in runner-fixtures.ts does.",
  );
}

const CREATE_TABLE_OPERATIONS = [
  '_prisma.create-table.prisma_signatures',
  '_prisma.create-table.prisma_config',
  '_prisma.create-table.prisma_ledger',
];

const createTableOperations = (
  (migrations[0]?.ops ?? []) as readonly SqlMigrationPlanOperation<unknown>[]
).filter((op) => CREATE_TABLE_OPERATIONS.includes(op.id));
if (createTableOperations.length !== CREATE_TABLE_OPERATIONS.length) {
  throw new Error(
    `The first migration of the SQLite target's _prisma space has ${createTableOperations.map((op) => op.id).join(', ')}, not ${CREATE_TABLE_OPERATIONS.join(', ')}.`,
  );
}

/** The statements the first migration of the SQLite target's `_prisma` space creates Prisma's own tables with, taken from the migration itself, so these tests use the tables the commands create. */
export const PRISMA_TABLES_SQL = createTableOperations
  .flatMap((op) => op.execute.map((step) => step.sql))
  .join(';\n');

/** A database a release candidate of Prisma 8 set up: its tables, as it created them, and the application's signature. */
export const RELEASE_CANDIDATE_TABLES_SQL = [
  ...releaseCandidatePrismaTables("strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  `INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash") VALUES ('app', 'abc', 'def')`,
].join(';\n');
