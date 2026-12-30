# @internal/mysql

MySQL client, configuration, contract builder and control client for Prisma 8.

## Package Classification

- **Domain**: extensions
- **Layer**: adapters
- **Plane**: multi-plane (shared, migration, runtime)

## Purpose

Wires the MySQL target, adapter and driver together for a project's `prisma.config.ts` and for TypeScript contracts.

## Responsibilities

- **`defineConfig`** (`./config`): a MySQL project's configuration.
  - **Contract paths.** It reads a TypeScript contract in a `.ts` file, or a Prisma schema: a `.prisma` file or a glob, given as a path or as the entry `{ path, requiredCapabilities }`. It refuses a TypeScript contract in a `.mts`, `.cts` or `.tsx` file with `CONFIG.VALIDATION_FAILED`.
  - **Required capabilities.** A Prisma schema lists the capabilities the contract requires in a `capabilities` block, usually `+mysql8_4` and `+mysqlDriver`, as `prisma orm init` writes it. Until Prisma 9.0 it may instead list them in the entry's `requiredCapabilities`, usually `[...mysql8_4, ...mysqlDriver]`, but not in both places. A schema that lists them in neither is refused when the contract is loaded, with the block to add.
  - **Enums.** A `.prisma` contract types a text `enum` block as a native MySQL enum (`mysql/enum@1`) and an integer one as `int`.
  - **`createMysqlDefineConfig`** builds the Prisma schema part of that function from a target's pack, control target, adapter and driver, so a target that extends MySQL, such as MariaDB, gets its own `defineConfig` without a copy. It is for the facades of databases that extend MySQL, not for applications, which use `defineConfig`.
  - **Exports.** Factories for the facades of databases that extend MySQL each go in their own entry, as `createMysqlDefineContract` does in `./define-contract`; `createMysqlDefineConfig` stays in `./config` because it was published there first.
- **`defineContract`** (`./contract-builder`): the TypeScript contract builder bound to the MySQL pack and the MySQL adapter's contract contributions. It requires `requiredCapabilities`, usually `[...mysql8_4, ...mysqlDriver]`: what MySQL 8.4 provides and what the MySQL driver's connection provides. A list without `conn.interactiveTransactions`, which `mysqlDriver` includes, makes `transaction()` unavailable: calling it is a type error when the contract's type is known, and is refused otherwise. Both lists are exported from `./contract-builder` and `./config`. `createMysqlDefineContract({ target, adapter })`, in its own entry `./define-contract` because applications do not use it, builds it for a target that extends MySQL from that target's pack and its adapter's contract contributions.
- **`createMysqlControlClient`** (`./control`): a control client for `migration plan`, `db migrate`, `db verify`, `db sign` and introspection.
- **`./migration`**: what a MySQL `migration.ts` imports: `Migration`, `MigrationCLI` and the column and constraint helpers. `defineConfig` names it in `migrations.module`.
- **`./contract-types`**: re-exports, as types only, the framework contract types, the SQL family contract types, and the MySQL codec and operation types: everything a generated `contract.d.ts` imports. `defineConfig` names it in `contract.typesModule`.
- **`mysql({ contract, url })`** (`./runtime`): a lazy MySQL client with `orm`, `sql`, `raw`, `query`, `execute`, `transaction` and `close`, as `sqlite(...)` and `postgres(...)` have. It connects on its first query. As in `postgres(...)`, the URL must use `mysql://` (`RUNTIME.BINDING_INVALID` otherwise), a query reads its whole result before the first row unless `stream: true` is set, and `poolOptions` takes `connectionTimeoutMillis` (20 seconds by default) and `idleTimeoutMillis` (30 seconds), plus `max` (10), the pool size, as `postgres(...)` has. A Postgres user can also pass a `pg.Pool` of their own, but the MySQL driver always builds its pool, because it depends on capability flags set when each connection signs in. `stream` must be a boolean (`RUNTIME.ARGUMENT_INVALID` otherwise, checked when `mysql()` is called, as `postgres()` checks `cursor`); it is not a cursor with a batch size, because MySQL has no server-side cursor for a query. With `stream: true`, a statement awaited inside the loop over a stream on the same transaction never finishes, as on Postgres with `cursor`. When a transaction ends before all rows of a stream in it are read, it closes the stream, and reading on fails with `RUNTIME.TRANSACTION_CLOSED`; on a transaction from `connection.transaction()`, only after the rows that had arrived, and not if the whole result had arrived. On a transaction from `connection.transaction()`, if a write that returns rows fails on a later row, reading on fails with its error instead.
- **`BigNumber`** (`./runtime`): the class from `bignumber.js` a `Decimal` field without `as` reads and writes ([Decimal values](../../../../../docs/reference/scalar-types.md#decimal-values)).
- **`./init`**: the init contribution `prisma orm init` loads after installing the package, which it takes by its package name, `--target @prisma/orm-mysql`. Its default export is an `InitContribution` (from `@internal/cli/init-contribution`):
  - **Files it writes:** the PSL and TypeScript starter contracts, `db.ts` (`mysql({ contract, url: process.env['DATABASE_URL']! })`), the `.env.example` body with a `mysql://` URL, and the quick reference (`src/init/init-quick-reference.md`, copied into `dist/`).
  - **Required capabilities:** the PSL starter contract lists them in a `capabilities` block after `// use prisma-8` (`+mysql8_4` and `+mysqlDriver`), and the TypeScript one in `defineContract`, so the config's contract entry is the path alone.
  - **Driver and server:** it installs no driver, since `mariadb` is a dependency of the package, states no server requirement and has no `--probe-db` probe.
  - **Imports:** it imports no framework code that runs.
- **`contractFromJson`** (`./static`): validates an emitted `contract.json` once; `mysqlStatic` gives the query surfaces without a driver.
- **`createMysqlClient({ target, adapter, driver, urlSchemes })`** (`./runtime`) and **`createMysqlStatic({ target, adapter })`** (`./static`): build the client and static functions of MySQL or of a database that extends it, which names itself by the target's `displayName` in its errors; `mysql()` and `mysqlStatic()` are these applied to MySQL's components, and `mysqlUrlSchemes` lists the URL schemes `mysql()` accepts. `createMysqlStatic` returns `{ contractFromJson, staticContext }`, so a target's `contractFromJson` and its client validate with one validator. `MysqlOptions`, `MysqlOptionsBase` and `MysqlClient` take the target id as a type parameter, `mysql` by default.
- Published as `@prisma/orm-mysql`.

## Transaction isolation

Import `mysql, { IsolationLevel }` from `@prisma/orm-mysql/runtime`. `mysql({ contract, url, transactionOptions: { isolationLevel: IsolationLevel.RepeatableRead } })` sets the default for callback transactions. `db.transaction(fn, { isolationLevel: IsolationLevel.Serializable })` overrides it for one call. String literals remain accepted. Supported values are `ReadUncommitted`, `ReadCommitted`, `RepeatableRead`, and `Serializable`.

An omitted or `undefined` local level inherits the factory default; without either, the transaction uses the server/session default. Invalid options, including `null` and unknown keys, fail before connection acquisition. Factory defaults do not affect manually started runtime transactions.

ORM-owned transactions use ReadCommitted. ORM operations inside an explicit transaction participate in that transaction without changing its isolation or starting another transaction. Isolation settings apply only to the next transaction; the session default is not changed. UTC session setup remains enabled.

Callback options also accept `timeout` defaults and overrides. Local `undefined` inherits; `null` disables an inherited deadline independently of isolation. Implicit ORM and manual transactions remain untimed. See [callback timeouts](../../../../../docs/reference/transaction-options.md#timeout).

`tx.transaction(async (inner) => ...)` runs the callback in a savepoint, and `inner` has the same type and members as `tx` (`MysqlTransactionContext<Contract>`, which MariaDB's `MariadbTransactionContext` aliases), to any depth. It takes no options. When the callback throws, the work since the savepoint is rolled back, the call rejects with the same error and `tx` can be used again.

## Environment requirements

`mysql(...)` hands each value to the `mariadb` package, which writes it into the statement as a quoted, escaped literal. A value stays inside its literal only while these hold. Prisma's own SQL meets them; raw SQL, stored procedures and triggers must too. The [driver's README](../3-driver/README.md#environment-requirements) gives the detail.

1. **The session's `sql_mode` must not contain `NO_BACKSLASH_ESCAPES` or `ANSI_QUOTES`.** The driver removes both on every connection it opens; raw SQL, stored procedures and triggers must not add either back, and a mode set on a pooled connection stays on it until it closes. With either mode on, MySQL ends a string or identifier where the package does not, so a value can land outside its literal and run as SQL. The driver refuses a statement with values while MySQL reports `NO_BACKSLASH_ESCAPES` (`RUNTIME.SQL_MODE_UNSUPPORTED`). It cannot see `ANSI_QUOTES`, which MySQL does not report, and after a stored procedure that sets `sql_mode`, MySQL can report a backslash mode the session no longer has, so the driver either sends a value the package escaped for the wrong mode or refuses one while the mode is off.
2. **The session's `character_set_client` and `character_set_results` must stay utf8mb4.** The driver sets them on every connection and refuses a `charset` in the URL; raw SQL, stored procedures and triggers must not change them, with `SET NAMES`, `SET CHARACTER SET` or a `SET` of either variable. After a change to `character_set_client` to a set where the second byte of some characters is a backslash, such as `sjis`, `cp932`, `big5` or `gbk`, the package misreads where a string in raw SQL ends, and a value can run as SQL; in any other set, text it cannot hold is replaced, such as `é` with `?`. After a change to `character_set_results`, every text value read back is wrong, with no error. A `SET NAMES` inside a stored procedure leaves `character_set_results` changed after the procedure returns. The driver refuses a statement with values while it cannot confirm `character_set_client` is utf8mb4 (`RUNTIME.CHARACTER_SET_UNSUPPORTED`). It cannot see a change to `character_set_results`. It sees `character_set_client` only while `session_track_system_variables` includes it, as MySQL's default does; on a server whose default character set is not utf8mb4, leaving it out makes the driver refuse every statement with values.
3. **Raw SQL must not contain a shape the package's placeholder search misreads.** In the first three, the package can put a value inside what MySQL reads as a string literal, and the value runs as SQL:
   - a value directly followed by `'`, `"`, `` ` ``, `#`, `/*`, or a `--` that opens a comment, as in `${a}''`; put a space after the value;
   - a block comment that opens with `/*/`;
   - `--` followed by DEL (0x7f);
   - two values with nothing between them, as in `${a}${b}`, which MySQL then refuses as a syntax error.

The ORM's writes also need these:

- **Binary logging, when it is on, must be row-based (`binlog_format = ROW`, MySQL 8.4's default).** ORM-owned transactions use READ COMMITTED, and with statement-based logging InnoDB refuses writes at that level with MySQL error 1665. Explicit transactions keep their selected or server/session isolation.
- **The session's `sql_mode` must keep `NO_AUTO_VALUE_ON_ZERO`.** The driver adds it on every connection it opens, so an explicit 0 in an auto-increment column is stored as 0, as on Postgres. Without it MySQL stores a generated value instead, and the ORM's read-back by the key it wrote finds no row and fails with `ORM.MUTATION_ROW_MISSING`.
- **The contract must list every unique index of a table the ORM upserts into.** MySQL has no way to limit `ON DUPLICATE KEY UPDATE` to the columns `conflictOn` names, so it fires on any unique key. When the insert collides on an index the contract does not list and no row has the `conflictOn` values, the read-back finds no row, the call fails with `ORM.MUTATION_ROW_MISSING` and the transaction rolls back. When a row with those values also exists, MySQL can update the row the unlisted index matched, and the call returns the `conflictOn` row unchanged, with no error. `db verify --strict` reports unique indexes the contract does not list.

## Testing

`test/fixtures/` holds a test contract of users, posts and roles in PSL with its emitted `generated/` files, which `pnpm fixtures:check` keeps stable. The live tests need a MySQL server and fail when `MYSQL_URL` is not set. `docker compose up -d --wait mysql` at the repository root starts MySQL 8.4 for them: `MYSQL_URL='mysql://root:root@127.0.0.1:3307/mysql?allowPublicKeyRetrieval=true' pnpm test`. The server has no TLS, so the URL lets the driver fetch its public key to sign in with `caching_sha2_password`.

The ORM live tests (reads, includes, writes, raw SQL and transaction ownership) run against MySQL and MariaDB from one place, the private package `@internal/mysql-live-tests` (`packages/3-targets/mysql/3-live-tests`). This package keeps its own live tests of migrations and introspection.
