---
changes:
  - id: name-the-prisma-schema
    summary: |
      On PostgreSQL, Prisma's own tables are now in the schema `prisma`, not `prisma_contract`, and the `marker` table is replaced by `prisma.signatures`, one row per contract space, and `prisma.config`, which holds the database's policies. Extension code and tests that name `prisma_contract` in SQL, such as a query of `prisma_contract.marker` or a test helper that drops the schema to reset the database, must name `prisma`; a query of which contract a space is at must read `prisma.signatures`, and a query of the policies must read `prisma.config`.
    detection:
      glob: "**/*"
      contains:
        - "prisma_contract"
  - id: prisma-tables-api-breaks
    summary: |
      `@prisma/orm-target-postgres` no longer exports `buildControlTableBootstrapQueries` or `buildSignMarkerBootstrapQueries`, `PostgresControlAdapter.markerLocation` is typed `string`, and `PostgresControlAdapter` has a new method, `readSignatureDiscriminated`. A marker read (`MarkerReadResult`) can return the new kind `earlier-release`, the runner's error codes include `MIGRATION.PRISMA_TABLES_MISSING`, and `ControlClient` has a new required method, `bringPrismaSpaceUpToDate`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "buildControlTableBootstrapQueries"
        - "buildSignMarkerBootstrapQueries"
        - "markerLocation"
        - "readSignatureDiscriminated"
        - "PostgresControlAdapter"
        - "MarkerReadResult"
        - "SqlMigrationRunnerErrorCode"
        - "ControlClient"
---

# Prisma's own tables are in the `prisma` schema

## `name-the-prisma-schema`

Prisma 8 keeps a few tables of its own in a PostgreSQL database. The release candidates kept them in a schema named `prisma_contract`: `marker` recorded which contract each contract space was last brought to, and from `8.0.0-rc.25` on the application's row could also hold the database's policies, under its `meta` column; a contract space is a set of tables with its own contract and migrations, such as the application's or the one an extension carries. `ledger` records each migration applied, and `contract` holds the contract of each migration. They are now in a schema named `prisma`, and `marker` is replaced by two tables. `prisma.signatures` has one row for each contract space, with the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at` (the release candidates' `updated_at`); `contract_json`, `canonical_version`, `app_tag` and `meta` are gone. `prisma.config` has at most one row, whose `policies` column holds the change policy and the data protection policy; no row means the default policies. `ledger` and `contract` keep their names and columns. Prisma creates them with migrations of its own, which `prisma db init`, `db update`, `db migrate` and `db sign` apply before anything else, and which rename `prisma_contract` to `prisma` on a database a release candidate set up.

Search the extension's code, scripts and tests for `prisma_contract`, outside `node_modules` and build output, and replace it with `prisma`. `prisma` needs no quotes in SQL. The usual cases:

- A test helper that resets the database between tests by dropping the schema. If it dropped only `prisma_contract`, `prisma` now survives the reset, and the next test finds the signature rows of the previous one.

  ```ts
  // Before
  await driver.query('drop schema if exists prisma_contract cascade');

  // After
  await driver.query('drop schema if exists prisma cascade');
  ```

- A test that reads the marker to check which contract a space was brought to reads `prisma.signatures`. It now also has a row for the contract space `_prisma`, the space of Prisma's own tables, so leave it out of a query whose test expects only the application's and the extension's rows:

  ```sql
  -- Before
  select space, core_hash from prisma_contract.marker order by space;

  -- After
  select space, core_hash from prisma.signatures where space <> '_prisma' order by space;
  ```

- A test that reads another column of the marker: the policies it read from `meta -> 'policies'` on the application's row are in the `policies` column of `prisma.config`, `updated_at` is now `signed_at`, and nothing replaces `contract_json`, `canonical_version` or `app_tag`.

- A test that creates Prisma's tables by hand must create them in `prisma`. A test that runs the migration runner directly, without the commands above, now fails with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's tables exist. Create only Prisma's tables first, with the control client's `bringPrismaSpaceUpToDate()`, or with `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` when the test has no control client. Do not use `prisma db init` or `dbInit` for this: they also bring the application's or the extension's own space to its contract, so a test of that space's first migration no longer starts from an empty database.

## `prisma-tables-api-breaks`

These changes reach code that uses the platform packages, or a facade's paths that re-export them, such as `@prisma/orm-postgres/target/contract-free`. Code that only builds and queries with a facade's client is not affected.

- **`buildControlTableBootstrapQueries` and `buildSignMarkerBootstrapQueries` are removed.** Prisma's own tables are now created by the Prisma space's migration. Code that ran these statements to prepare a database calls `bringPrismaSpaceUpToDate()` on the control client instead, or `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` without a client.
- **`PostgresControlAdapter.markerLocation` is typed `string`.** It was the literal type `"prisma_contract.marker"`. Code that compared it with that literal compares with `"prisma.signatures"`, or uses the value it holds.
- **`PostgresControlAdapter` has a new method, `readSignatureDiscriminated`.** It reads one space's row of `prisma.signatures`, without the policies in `prisma.config`, so a role needs `SELECT` on `prisma.signatures` only; the runtime adapter's check on first use calls it. It returns a `MarkerReadResult`, like `readMarkerDiscriminated`, which still reads the policies too. Code that only calls the adapter's existing methods is not affected.
- **`MarkerReadResult` has a new kind, `earlier-release`.** A marker read returns it when Prisma's own tables are still in a release candidate's schema. Code that switches over the kinds exhaustively handles it, for example by reporting that the database needs `prisma db migrate`.
- **`SqlMigrationRunnerErrorCode` includes `MIGRATION.PRISMA_TABLES_MISSING`.** The runner returns it when asked to apply a space before Prisma's own tables exist. Code that switches over the codes exhaustively handles it.
- **`ControlClient` has a new required method, `bringPrismaSpaceUpToDate`.** Code that only calls a control client is not affected. Code that implements `ControlClient` itself, such as a test double or a `createClient` factory passed to `executeMigrateShowPlan`, adds the method; it may return `undefined` when the target carries no Prisma space.
