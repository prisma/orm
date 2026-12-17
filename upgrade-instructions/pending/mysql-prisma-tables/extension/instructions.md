---
changes:
  - id: mysql-prisma-tables-renamed
    summary: |
      On MySQL and MariaDB, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures`, `prisma_config` and `prisma_ledger`. Extension code and tests that name the old tables in SQL must name the new ones: `prisma_signatures` for which contract a space is at (`signed_at` in place of `updated_at`), `prisma_config` for the policies, `prisma_ledger` for the ledger.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
  - id: mysql-prisma-tables-api-breaks
    summary: |
      `@prisma/orm-target-mysql` no longer exports `MARKER_TABLE_NAME`, `LEDGER_TABLE_NAME` or `CONTROL_TABLE_NAMES` (and the `./target/control-tables` entry is gone), nor `buildControlTableBootstrapQueries` or `buildSignBootstrapQueries`. The table names are `PRISMA_TABLE_NAMES` and `isReservedTableName` from `./target/contract-free`. The MySQL migration runner, and a direct sign of a MySQL or MariaDB database, refuse with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's own tables exist; they no longer create them.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "MARKER_TABLE_NAME"
        - "LEDGER_TABLE_NAME"
        - "CONTROL_TABLE_NAMES"
        - "target/control-tables"
        - "buildControlTableBootstrapQueries"
        - "buildSignBootstrapQueries"
  - id: sql-control-adapter-creates-no-tables
    summary: |
      `SqlControlAdapter` from `@prisma/orm-family-sql/family/control-adapter` no longer has `bootstrapControlTableQueries` or `bootstrapSignQueries`, and `SqlControlFamilyInstance` no longer has `bootstrapControlTableQueries`: every SQL target's own tables are created by its `_prisma` contract space, and `signSpaces` creates no table. `PostgresControlAdapter` and `SqliteControlAdapter` lose the two methods too. `@prisma/orm-target-postgres` and `@prisma/orm-target-sqlite` no longer export `PRISMA_TABLES_MISSING_WHY` or `prismaTablesMissingSummary`; `@prisma/orm-family-sql/family/control` exports `prismaTablesMissingFailure`, `errorPrismaTablesMissing` and `errorPrismaTablesAtEarlierContract`, which each target calls with its `PRISMA_TABLES_LOCATIONS`. The text of the failure has no function of its own.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "bootstrapControlTableQueries"
        - "bootstrapSignQueries"
        - "PRISMA_TABLES_MISSING_WHY"
        - "prismaTablesMissingSummary"
---

# Prisma's own tables on MySQL and MariaDB have new names

## `mysql-prisma-tables-renamed`

Search extension code and tests for `_prisma_marker` and `_prisma_ledger`, outside `node_modules`, build output and the extension's recorded migrations. Read the recorded migrations too, but do not edit them: a migration's hash covers its SQL. If a recorded migration that names one of these tables will still run on a database that has not applied it, stop and tell the extension's author that from this release it fails there, because the table no longer exists; the author decides how to replace it. In each other match, name `prisma_signatures` where the code reads or writes a space's signature (its columns are `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`), `prisma_config` where it reads or writes the policies (one row, column `policies`), and `prisma_ledger` where it reads the ledger (without `contract_json_before` and `contract_json_after`). Both tables also hold rows for the space `_prisma`; a query that lists every space should leave them out with `WHERE space <> '_prisma'`.

## `mysql-prisma-tables-api-breaks`

- Replace `MARKER_TABLE_NAME` with `PRISMA_TABLE_NAMES.signatures`, `LEDGER_TABLE_NAME` with `PRISMA_TABLE_NAMES.ledger`, and a test of `CONTROL_TABLE_NAMES` with `isReservedTableName`, which also covers the release candidates' table names and compares without regard to letter case. Import them from `@prisma/orm-target-mysql/target/contract-free`, not `@prisma/orm-target-mysql/target/control-tables`.
- Remove calls to `buildControlTableBootstrapQueries` and `buildSignBootstrapQueries`. Code that ran their statements to create Prisma's tables before running the migration runner or signing a database directly applies the target's `_prisma` contract space instead: call `bringPrismaContractSpaceUpToDate` on the control client, or, without the control client, `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` with the MySQL or MariaDB target descriptor's `contractSpace`. The commands `db init`, `db update`, `db migrate` and `db sign` already do this.

## `sql-control-adapter-creates-no-tables`

- In a class that implements `SqlControlAdapter`, delete `bootstrapControlTableQueries` and `bootstrapSignQueries`. A target whose tables those methods created gives its control target descriptor a `contractSpace` whose first migration creates them, as the PostgreSQL, SQLite and MySQL targets do.
- Remove calls to `bootstrapControlTableQueries` on a `SqlControlFamilyInstance`, and to either method on `PostgresControlAdapter` or `SqliteControlAdapter`. Apply the target's `_prisma` contract space instead, as above.
- A migration runner that built its `MIGRATION.PRISMA_TABLES_MISSING` failure from `PRISMA_TABLES_MISSING_WHY` and the target's `prismaTablesMissingSummary(tables)` builds it with `prismaTablesMissingFailure({ missing, locations: PRISMA_TABLES_LOCATIONS, signatureLocation })` from `@prisma/orm-family-sql/family/control`, and returns it as the runner's failure. `missing` are the tables as messages write them. On SQLite, MySQL and MariaDB, `PRISMA_TABLES_LOCATIONS` is exported from `@prisma/orm-target-sqlite/target/contract-free` and `@prisma/orm-target-mysql/target/contract-free`. `@prisma/orm-target-postgres` publishes neither `PRISMA_TABLES_LOCATIONS` nor `prismaTableLocation`: code outside it passes its own value of the type `PrismaTablesLocations`, exported from `@prisma/orm-family-sql/family/control`, whose `location` names the schema `prisma` and whose `releaseCandidateLocation` names the schema `prisma_contract`, as the PostgreSQL target's messages do, and writes each missing table with its schema, such as `prisma.signatures`:

  ```ts
  const locations: PrismaTablesLocations = {
    location: 'the schema `prisma`',
    releaseCandidateLocation: 'the schema `prisma_contract`',
  };
  ```
- Code that used `PRISMA_TABLES_MISSING_WHY` or `prismaTablesMissingSummary` only for their text, for example to print or compare it, has no replacement function: build the failure with `prismaTablesMissingFailure` and read its `message` (the summary) and `why`. A refusal raised by Prisma carries the same text in its error.
