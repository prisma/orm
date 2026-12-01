import { releaseCandidatePrismaTables } from '../migrations/fixtures/release-candidate-prisma-tables';

/** Prisma's own tables as the first migration of the `_prisma` space creates them. */
export const PRISMA_TABLES_SQL = `
  CREATE TABLE prisma_signatures (
    space TEXT NOT NULL PRIMARY KEY,
    core_hash TEXT NOT NULL,
    profile_hash TEXT NOT NULL,
    invariants TEXT NOT NULL DEFAULT '[]',
    signed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE prisma_config (
    id INTEGER NOT NULL DEFAULT 1 PRIMARY KEY CHECK (id = 1),
    policies TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE prisma_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    space TEXT NOT NULL,
    migration_name TEXT NOT NULL,
    migration_hash TEXT NOT NULL,
    origin_core_hash TEXT,
    origin_profile_hash TEXT,
    destination_core_hash TEXT NOT NULL,
    destination_profile_hash TEXT,
    operations TEXT NOT NULL
  );
`;

/** A database a release candidate of Prisma 8 set up: its tables, as it created them, and the application's signature. */
export const RELEASE_CANDIDATE_TABLES_SQL = [
  ...releaseCandidatePrismaTables("strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  `INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash") VALUES ('app', 'abc', 'def')`,
].join(';\n');
