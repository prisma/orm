# @internal/mariadb

MariaDB configuration, control client, migration classes and query client for Prisma 8.

## Package Classification

- **Domain**: extensions
- **Layer**: adapters
- **Plane**: multi-plane (shared, migration, runtime)

## Purpose

Wires the MariaDB target, adapter and driver together for a project's `prisma.config.ts`, the CLI, each `migration.ts` and the application's client.

## Responsibilities

- **`defineConfig`** (`./config`): a MariaDB project's configuration, built with MySQL's `createMysqlDefineConfig`.
  - **Contract paths.** The contract is a TypeScript contract in a `.ts` file, or a Prisma schema: a `.prisma` file or a glob, given as a path or as the entry `{ path, requiredCapabilities }`. A TypeScript contract in a `.mts`, `.cts` or `.tsx` file is refused with `CONFIG.VALIDATION_FAILED`.
  - **Required capabilities.** A Prisma schema lists the capabilities the contract requires in a `capabilities` block, usually `+mariadb10_11` and `+mariadbDriver`. Until Prisma 9.0 it may instead list them in the entry's `requiredCapabilities`, usually `[...mariadb10_11, ...mariadbDriver]`, but not in both places. A schema that lists them in neither is refused when the contract is loaded, with the block to add.
- **`defineContract`** (`./contract-builder`): MySQL's `createMysqlDefineContract` applied to MariaDB's pack and its adapter's contract contributions, so a contract written in TypeScript carries target `mariadb` and the capabilities its author lists, usually `[...mariadb10_11, ...mariadbDriver]`, and emits the same `contract.json` as the same models written in PSL. The entry's other helpers (`field`, `model`, `rel`, `enumType`, `gen` and the rest) are MySQL's, which name no target. A list without `conn.interactiveTransactions`, which `mariadbDriver` includes, makes `transaction()` unavailable: calling it is a type error when the contract's type is known, and is refused otherwise.
- **`createMariadbControlClient`** (`./control`): a control client for `migration plan`, `db migrate`, `db verify`, `db sign` and introspection.
- **`./migration`**: what a MariaDB `migration.ts` imports: `Migration`, which is `MariadbMigration`, `MigrationCLI` and the rest of MySQL's migration module. `defineConfig` names it in `migrations.module`.
- **`./contract-types`**: re-exports, as types only, the framework contract types, the SQL family contract types, the MariaDB codec types and the MySQL target's operation types: everything a generated `contract.d.ts` imports. `defineConfig` names it in `contract.typesModule`.
- **`mariadb({ contract, url })`** (`./runtime`): MySQL's `createMysqlClient` applied to MariaDB's runtime target, adapter and driver. It takes every option `mysql()` takes (`MariadbOptions`) and returns a `MariadbClient`. Every type the entry exports has a MariaDB name: `MariadbPoolOptions`, `MariadbTransactionOptions`, `MariadbBindingInput` and the rest alias MySQL's. The URL must use `mariadb://` or `mysql://`. A contract emitted for another target fails with `RUNTIME.CONTRACT_TARGET_MISMATCH`. MariaDB loads includes with one query per relation, since MariaDB 10.11 provides neither `db.outerReferencesInDerivedTables` nor `db.jsonAggWithoutTruncation`.
- **`BigNumber`** (`./runtime`): the class from `bignumber.js` a bare `Decimal` field reads and writes ([Decimal values](../../../../../docs/reference/scalar-types.md#decimal-values)).
- **`contractFromJson`** and the static context (`./static`): both from one call to MySQL's `createMysqlStatic`, so they validate with one validator.

## Requirements

These hold on MariaDB 10.11 as on MySQL 8.4; each was checked on a live MariaDB 10.11 server.

- **Transactions the ORM owns run at READ COMMITTED.** The driver starts each with `SET TRANSACTION ISOLATION LEVEL READ COMMITTED`. A `db.transaction()` without an isolation level, and a statement outside a transaction, run at the server's default, REPEATABLE READ on MariaDB 10.11. Prisma sets no session isolation level.
- **Binary logging, when it is on, must be row-based or mixed (`binlog_format = ROW` or `MIXED`, MariaDB 10.11's default being `MIXED`).** With `binlog_format = STATEMENT`, InnoDB refuses a write at READ COMMITTED with error 1665, "Cannot execute statement: impossible to write to binary log", so every ORM write fails.
- **`session_track_system_variables` must keep `character_set_client`,** as MariaDB 10.11's default does. The driver confirms from it that the connection reads statements as utf8mb4 before it sends values, and refuses them otherwise (`RUNTIME.CHARACTER_SET_UNSUPPORTED`).
- **The session's `sql_mode` must not contain `NO_BACKSLASH_ESCAPES` or `ANSI_QUOTES`.** The driver removes both on every connection; raw SQL, stored procedures and triggers must not set them again. The MySQL driver's [environment requirements](../../1-mysql/3-driver/README.md#environment-requirements) give the detail, and hold on MariaDB too.

## Testing

The live tests need a MariaDB server and fail when `MARIADB_URL` is not set. `docker compose up -d --wait mariadb` at the repository root starts MariaDB 10.11 for them: `MARIADB_URL='mysql://root@127.0.0.1:3308/' pnpm test`. `test/fixtures/` holds PSL contracts the tests emit in memory, and `test/fixtures/generated/` the example contract emitted by `pnpm emit`.

MySQL's ORM live suites run against MariaDB from [`@internal/mysql-live-tests`](../../3-live-tests/README.md).
