---
changes:
  - id: sqlite-prisma-tables-renamed
    summary: |
      On SQLite, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures`, `prisma_config` and `prisma_ledger`. Extension code and tests that name the old tables in SQL must name the new ones: `prisma_signatures` for which contract a space is at (`signed_at` in place of `updated_at`), `prisma_config` for the policies, `prisma_ledger` for the ledger.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
  - id: sqlite-prisma-tables-api-breaks
    summary: |
      `@prisma/orm-target-sqlite` no longer exports `MARKER_TABLE_NAME`, `LEDGER_TABLE_NAME` or `CONTROL_TABLE_NAMES` (and the `./target/control-tables` entry is gone), nor `buildControlTableBootstrapQueries` or `buildSignBootstrapQueries`. The table names are `PRISMA_TABLE_NAMES` and `PRISMA_OWNED_TABLE_NAMES` from `./target/contract-free`. The SQLite migration runner, and a direct sign of a SQLite database, refuse with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's own tables exist; they no longer create them.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "MARKER_TABLE_NAME"
        - "LEDGER_TABLE_NAME"
        - "CONTROL_TABLE_NAMES"
        - "target/control-tables"
        - "buildControlTableBootstrapQueries"
        - "buildSignBootstrapQueries"
---

# Prisma's own tables on SQLite have new names

## `sqlite-prisma-tables-renamed`

Search extension code and tests for `_prisma_marker` and `_prisma_ledger`. In each match, name `prisma_signatures` where the code reads or writes a space's signature (its columns are `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`), `prisma_config` where it reads or writes the policies (one row, column `policies`), and `prisma_ledger` where it reads the ledger (without `contract_json_before` and `contract_json_after`). Both tables also hold rows for the space `_prisma`; a query that lists every space should leave them out with `WHERE space <> '_prisma'`.

## `sqlite-prisma-tables-api-breaks`

- Replace `MARKER_TABLE_NAME` with `PRISMA_TABLE_NAMES.signatures`, `LEDGER_TABLE_NAME` with `PRISMA_TABLE_NAMES.ledger`, and `CONTROL_TABLE_NAMES` with `PRISMA_OWNED_TABLE_NAMES`, which also lists the release candidates' table names. Import them from `@prisma/orm-target-sqlite/target/contract-free`, not `@prisma/orm-target-sqlite/target/control-tables`.
- Remove calls to `buildControlTableBootstrapQueries` and `buildSignBootstrapQueries`. Code that ran their statements to create Prisma's tables before running the migration runner or signing a database directly applies the target's `_prisma` contract space instead: call `bringPrismaSpaceUpToDate` on the control client, or, without the control client, `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` with the SQLite target descriptor's `contractSpace`. The commands `db init`, `db update`, `db migrate` and `db sign` already do this.
