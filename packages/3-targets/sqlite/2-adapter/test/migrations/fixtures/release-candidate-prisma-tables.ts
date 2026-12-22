/**
 * The tables the release candidates of Prisma 8 created on SQLite, as the statements they ran, copied as text so nothing here depends on today's code. From `8.0.0-rc.15` on, `updated_at` defaults to the text the datetime codec writes; before it, to `datetime('now')`.
 */
export function releaseCandidatePrismaTables(
  updatedAtDefault: "datetime('now')" | "strftime('%Y-%m-%dT%H:%M:%fZ','now')",
): readonly string[] {
  return [
    `CREATE TABLE IF NOT EXISTS "_prisma_marker" (
  "space" TEXT NOT NULL PRIMARY KEY DEFAULT 'app',
  "core_hash" TEXT NOT NULL,
  "profile_hash" TEXT NOT NULL,
  "contract_json" TEXT,
  "canonical_version" INTEGER,
  "updated_at" TEXT NOT NULL DEFAULT (${updatedAtDefault}),
  "app_tag" TEXT,
  "meta" TEXT NOT NULL DEFAULT '{}',
  "invariants" TEXT NOT NULL DEFAULT '[]'
)`,
    `CREATE TABLE IF NOT EXISTS "_prisma_ledger" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "space" TEXT NOT NULL,
  "migration_name" TEXT NOT NULL,
  "migration_hash" TEXT NOT NULL,
  "origin_core_hash" TEXT,
  "origin_profile_hash" TEXT,
  "destination_core_hash" TEXT NOT NULL,
  "destination_profile_hash" TEXT,
  "contract_json_before" TEXT,
  "contract_json_after" TEXT,
  "operations" TEXT NOT NULL
)`,
  ];
}
