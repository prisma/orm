# Code review, phase 2, round 1

Reviewed: 276feaf0ff and 2b93096e9b..55fbf1d7f0 (MySQL, MariaDB and SQLite brought to PostgreSQL's design). Read against the slice spec, the implementation notes, the PostgreSQL reference and the repository rules.

## Summary

The production code does what the slice is for. Each target holds a version table and a reader, each driver declares `conn.interactiveTransactions` on its descriptor and instance, each adapter declares `[]`, and the public adapter lists are gone. The facades take the author's list in `defineContract` and in a contract entry, refuse a missing one with the line to write, and check `conn.` keys at compile time. Signing and both runners check the database's version with the shared comparison. No code under `postgres/`, `packages/1-framework` or the Mongo packages changed in this phase. I found no correctness defect in production code. The findings are gaps in the tests that the implementation notes cite for acceptance criteria 1 and 10, and a few small inconsistencies.

## Findings

### 1. MySQL's and MariaDB's signing check has no test, and MariaDB's wiring of its own table has none at all (should fix)

`packages/3-targets/mysql/1-mysql/1-target/src/core/migrations/control-target.ts` ~77-83 implements `databaseCapabilitiesNotProvided` for MySQL, and `packages/3-targets/mysql/2-mariadb/1-target/src/core/migrations/control-target.ts` ~6-9 passes `{ database: 'MariaDB', table: mariadbCapabilitiesByVersion }`. No test calls either descriptor's hook, and no test runs MariaDB's runner with MariaDB's table: the runner tests in `1-mysql/1-target/test/migrations/runner-branches.test.ts` use `createMysqlMigrationRunner` with MySQL's default.

Failure scenario: someone drops the `versions` argument from MariaDB's descriptor (or a refactor of `createMysqlControlTargetDescriptor` stops passing it to `createRunner` or the hook). MariaDB is then read against MySQL's table. A MariaDB 10.6 server (`[10, 6]` is newer than MySQL's `8.4` row) is accepted by `db sign` and `db migrate` instead of refused, and every finding says "MySQL". Every test still passes.

Acceptance criterion 10 asks for `db sign` failing with the `older-than-supported` text and `unrecognized-capabilities` on MySQL and MariaDB. The notes cite only the MySQL runner with a stub. Add unit tests that call `databaseCapabilitiesNotProvided` on MySQL's default descriptor and on MariaDB's with a `SqlSchemaIR` carrying `databaseVersion` (`'8.0.36'` and `'10.6.18-MariaDB'` give `older-than-supported` naming the right database and oldest version; the real table with `db.notAThing` gives `unrecognized-capabilities`). Also add one runner case through MariaDB's descriptor's `createRunner`. These need no server. The untracked `database-capabilities.live.test.ts` files in the working tree may cover the live half; I did not review them because they are not committed.

### 2. The emit tests for MySQL and MariaDB cannot detect a provided key being added (should fix)

`packages/3-targets/mysql/1-mysql/9-facade/test/config/required-capabilities.test.ts` ~34-53 and `packages/3-targets/mysql/2-mariadb/9-facade/test/required-capabilities.test.ts` ~33-52 (and SQLite's equivalent) emit with `[...row, ...driver]` and expect `row + driver`. The adapter declares `[]`, so the only provided key in the stack is the driver's `conn.interactiveTransactions`, which the author's list already holds.

Failure scenario: a regression adds the runtime driver's or a version row's keys to the stored list again (the defect the slice exists to prevent). The stored list is unchanged, because every provided key is already in the author's list, and the test passes. Acceptance criterion 1 ("stores only the author's list") is therefore not shown by the cited test.

Write the list so it omits something the stack provides, for example `[...mysql8_4]` alone or `['db.jsonAgg']`, and assert the stored list is exactly that. SQLite already has such evidence through the `connect-without-returning-sqlite` and `without-returning-sqlite` fixtures, which drop `db.returning` and are checked by `pnpm fixtures:check`; MySQL and MariaDB have none.

### 3. No live MySQL or MariaDB refusal test (should fix, or record the deferral)

The implementation notes say no live test was added because neither server runs locally. Acceptance criterion 10 says the MySQL and MariaDB cases run in CI. The existing live tests (`2-mariadb/9-facade/test/migrate.live.test.ts`, the MySQL live tests) now run the version check on the happy path against real servers, so reading `SELECT VERSION()` is exercised in CI. The refusal path against a real server is not. The untracked live test files in the working tree look like the fix; once committed they need a review round. If they are dropped, record the gap in the pull request.

### 4. Two near-identical runner checks, one per target (nit)

`ensureMysqlDatabaseProvidesCapabilities` (`1-mysql/1-target/src/core/migrations/database-capabilities.ts` ~54-80) and `ensureSqliteDatabaseProvidesCapabilities` (`sqlite/1-target/src/core/migrations/database-capabilities.ts` ~53-79) are the same loop with a different reader, query and database name, and PostgreSQL's runner has a third copy. A family helper taking `{ database, table, versionText, versionQuery, perSpaceOptions }` would leave one place to change the failure's shape. Not required by the design, which left the runners per target.

### 5. A contract value that is neither a string nor an entry gets a misleading message (nit)

`contractEntryOf` in `1-mysql/9-facade/src/config/define-config.ts` ~93-104 and `sqlite/9-facade/src/config/define-config.ts` ~63-73 end with `throw prismaSchemaPathWithoutCapabilities(String(contract), fix)`. A JavaScript config with `contract: undefined` or `{ path: 3 }` is told "Replace contract: 'undefined' with: contract: { path: 'undefined', … }". A message that says the contract is missing or not a path would be accurate. PostgreSQL's facade has no better behaviour here, so this is polish.

### 6. SQLite's `defineConfig` sends a `.mts` path to the Prisma schema refusal (nit)

`sqlite/9-facade/src/config/define-config.ts` ~63-66 treats `'./contract.mts'` as a Prisma schema path. Following the refusal's advice gives `{ path: './contract.mts', requiredCapabilities: [...] }`, which `prismaContract` then tries to parse as a Prisma schema. MySQL and MariaDB refuse it with `typescriptContractNotTs`. The notes record this as a departure ("it never had one"); it is a small fix to give SQLite the same refusal, but not needed for this slice.

### 7. The list names come from the newest-version constant, but the exports are written by hand (nit)

`required-capability-lists.ts` in each facade builds `mysql${MYSQL_NEWEST_VERSION.replace('.', '_')}`, while `contract-capabilities.ts` exports `mysql8_4` by hand. When a row is added and the constant moves to `'9.0'`, `init` and every refusal print `mysql9_0` until someone adds that export. The refusal tests hard-code `mysql8_4`, so they would fail and point at it, which is enough; a test that each name in `requiredCapabilityLists` is an export of `/config` and `/contract-builder` would state the intent directly.

### 8. Small inconsistencies (nit)

- `MariadbContractEntry` is not exported from `2-mariadb/9-facade/src/exports/config.ts`, while MySQL exports `MysqlContractEntry` and SQLite `SqliteContractEntry`.
- `sqlite/1-target/src/core/migrations/control-target.ts` ~79 keeps a bare `as MigrationRunner<'sql', 'sqlite'>` on a line this phase reformatted; MySQL's descriptor uses `blindCast` with a reason for the same cast. Pre-existing, but cheap to align.
- `1-mysql/2-adapter/src/core/capabilities.ts` says "MariaDB's adapter is this adapter"; MariaDB has its own adapter package that reuses MySQL's factory, which always sets this list. "MariaDB's adapter declares this list too" is accurate.
- `sqlite/1-target/test/fixtures/sqlite-contract.json` still lists the four removed keys (noted in the implementation notes; nothing reads it).
- `database-version-kept.test.ts`: the first assertion passes a real `SqlSchemaIR`, and the second plain data; only the second exercises `withRecordKeyNames`. Fine as is, noted only because the first case is weaker than it reads.

## Checked and found correct

- No public export of `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` or `sqliteAdapterCapabilities` remains; the internal `[]` constants remain as the design says. Remaining mentions are in `api.txt` / `api-breaks.json` (phase 3) and the frozen published-surface snapshot.
- No emitted MySQL, MariaDB or SQLite contract outside migration snapshots, hash-rule fixtures and the hand-written SQLite fixture lists `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`.
- SQLite's runner checks before `PRAGMA foreign_keys = OFF` and `BEGIN`; MySQL's inside the signature lock before the policy check; both mark the failure `databaseUnchanged` and name the space, as PostgreSQL's does.
- SQLite's post-apply verification now passes the target's hook, and the rebuilt trees (`sqliteActualSchema`, the rename working schema) keep `databaseVersion`.
- Version tables are `as const satisfies Record<Version, DatabaseCapabilities>`, rows frozen, range constants pinned by tests that compare against literals written by hand.
- The compile-time client check: `MysqlClientFactory` requiring the adapter and driver types is a sound departure; a default would let a target built on MySQL lose the check silently. The type tests use `@ts-expect-error` on the client call and also assert the key named by `<Database>StackProvides`, so they fail if the check stops naming the key.
- Package exports, tsdown entries and `architecture.config.json` entries exist for every new subpath (`./server-version`, `./server-version-range`, `./capabilities`). MariaDB's facade moved `@internal/driver-mysql` to dependencies, which it now needs at run time.
- Moving the two config-entry refusals beside `requiredCapabilitiesFor` is right: three facades share the text.
- Rewriting the example snapshots of each demo's newest migration is right: `fixtures:check` regenerates them and would fail otherwise, and their storage hashes do not change.
