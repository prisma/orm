# SQLite: what the code does with capabilities today, against the PostgreSQL design

Branch `tml-capabilities-provided-apart`, equal to origin/main at af32d5340a. Paths are relative to the repository root. Read first: `wip/mozart/pg-reference.md` and ADR 335 (`docs/architecture docs/adrs/ADR 335 - A contract lists the capabilities it requires.md`). ADR 335 says SQLite "still take[s] their capabilities from the fixed list their adapter declares" until it is rebuilt, and that a target whose features arrive in patch releases "exports a function that returns a version's list in place of a name per version".

## Short answer

Today SQLite's adapter declares one fixed list of eleven keys, ten `db.` and one `conn.`. Every route writes that list into every contract: the control stack at emit, `enrichContract`, and the facade's `defineContract`. The author cannot write a list (the facade's types omit `requiredCapabilities`). The target and driver declare none. Nothing reads the SQLite library version, nothing checks the database at signing or in the runner, and there is no compile-time stack check. The runtime connection check does run (it is in the SQL runtime for every client) and passes, because the adapter's profile carries `conn.interactiveTransactions`.

There is one SQLite driver, on `node:sqlite`, and it provides interactive transactions. Prisma names no minimum SQLite version anywhere. The library is the one Node bundles, and Prisma requires Node 24 or later. Every key in today's list has been in SQLite since 3.35 or earlier, so no capability differs between the versions a supported Node bundles.

## The 17 points

### Who declares what

**1. Target: what each version provides.** Not built. There is no version table and no version constants. The target declares `capabilities: []` in `packages/3-targets/sqlite/1-target/src/core/descriptor-meta-runtime.ts:24`; the control descriptor spreads it (`1-target/src/core/descriptor-meta.ts:11`, `1-target/src/core/migrations/control-target.ts:56`), and so does the runtime descriptor (`1-target/src/core/runtime/runtime-target.ts:11`).
To match: add a table from SQLite version to a frozen `as const` list of `db.` keys typed `DatabaseCapabilities`, a range module with the oldest and newest versions (importing nothing, like `postgres/1-target/src/core/server-version-range.ts`), and a test that pins each row and checks the first row is the minimum. See "Versions" below for what a version key should be.

**2. Driver: what its connection provides.** Not built. `packages/3-targets/sqlite/3-driver/src/core/descriptor-meta.ts:7` declares `capabilities: []`. The runtime descriptor spreads it (`3-driver/src/core/runtime/runtime-driver.ts:13`). The driver instance class `SqliteDriver` (`3-driver/src/sqlite-driver.ts:220`) has no `capabilities` field.
To match: add `3-driver/src/core/capabilities.ts` with `sqliteDriverCapabilities = ['conn.interactiveTransactions']` typed `ConnectionCapabilities`, an export entry for it (PostgreSQL has `3-driver/src/exports/capabilities.ts`), set it on the descriptor meta, and add `readonly capabilities = sqliteDriverCapabilities` to `SqliteDriver`. The runtime check reads the driver instance, not the descriptor (`packages/2-sql-family/5-runtime/src/sql-runtime.ts:394-398`).

**3. Adapter: nothing.** Today the adapter declares the whole list: `packages/3-targets/sqlite/2-adapter/src/core/capabilities.ts:3-15` (`sqliteAdapterCapabilities`). It reaches the contract contributions (`2-adapter/src/core/contract-contributions.ts:9`), the descriptor meta (`2-adapter/src/core/descriptor-meta.ts:11`, spread by the control descriptor `2-adapter/src/exports/control.ts:9` and the runtime descriptor `2-adapter/src/core/runtime/runtime-adapter.ts:47`) and the runtime profile (`2-adapter/src/core/adapter.ts:97`). It is exported publicly from `2-adapter/src/exports/adapter.ts:2` and appears in `packages/9-public/@prisma/orm-target-sqlite/api.txt:765-766`.
To match: make the list empty (or remove it), and drop `capabilities` from `sqliteAdapterContractContributions`. Removing or emptying a public export is an API break to record in `packages/9-public/@prisma/orm-target-sqlite/api-breaks.json`.

**4. Control descriptors declare nothing.** Today the adapter's control descriptor declares the full list (by spreading the meta, `2-adapter/src/exports/control.ts:9`). The target's and driver's control descriptors already declare `[]`, but only because their metas do. Once the driver meta carries `conn.interactiveTransactions`, the driver control descriptor (`3-driver/src/core/migrations/control-driver.ts`, which spreads `sqliteDriverDescriptorMeta` at line 15 import) must override `capabilities: []`, as PostgreSQL does in `postgres/3-driver/src/exports/control.ts:66-67`.

### What the author writes

**5. Facade exports the lists.** None exist. The facade source is `@internal/sqlite` at `packages/3-targets/sqlite/9-facade`; the public package `@prisma/orm-sqlite` (`packages/9-public/@prisma/orm-sqlite`) is generated from it (`src-gen`). There is no `contract/contract-capabilities.ts`. `exports/contract-builder.ts` and `exports/config.ts` export no lists.
To match: add `contract/contract-capabilities.ts` exporting one name per table row and `sqliteDriver`, from both entry points. Its API file `packages/9-public/@prisma/orm-sqlite/api.txt` changes.

**6. TypeScript contract.** `packages/3-targets/sqlite/9-facade/src/contract/define-contract.ts` passes the adapter's contributions (`adapter`, lines 35-37 and 172) to `buildBoundContract`, and the type `SqliteBaseScaffold` omits `requiredCapabilities` (line 71). So the author cannot write a list, and the contract gets the adapter's list through `requiredCapabilitiesOf` (`packages/2-sql-family/2-authoring/contract-ts/src/contract-lowering.ts:1427-1433`) and, at the type level, `DerivedCapabilities` (`contract-ts/src/contract-types.ts:115-119`).
To match: take `requiredCapabilities` as PostgreSQL's facade does (`postgres/9-facade/src/contract/define-contract.ts:97, 144, 223-249`): validate with `requiredCapabilitiesFor`, default with a warning record until 8.0, and stop passing capabilities through `adapter`. The adapter object is still needed for aggregate descriptors (`types.aggregateDescriptors`).

**7. Prisma schema contract.** `9-facade/src/config/define-config.ts:17-28` takes `contract: string` only, and calls `prismaContract(...)` at line 44 with no `requiredCapabilities`. A type test pins that it takes only a path (`9-facade/test/config/define-config.ready-config.types.test-d.ts`).
To match: accept `{ path, requiredCapabilities }` for a Prisma schema and refuse the list on a `.ts` entry, as `postgres/9-facade/src/config/define-config.ts:35-92` does; pass the list to `prismaContract`.

**8. Prisma 7 schema.** SQLite has no `prisma7Schema` and its init contribution has no `prisma7QuickReference`. Nothing to change unless SQLite gains Prisma 7 support.

**9. Validation.** `requiredCapabilitiesFor` lives in the PostgreSQL facade (`postgres/9-facade/src/contract/contract-capabilities.ts`). SQLite has none. Copy it, or move it somewhere both facades can import (the SQL family) — a choice to make.

**10. Release-candidate stopgap.** Nothing exists for SQLite; today it needs none, because the adapter's list fills every contract. Under the new design a SQLite contract with no list would get the newest version's list and the driver's, and `contract emit` would warn with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. PostgreSQL's machinery is facade-private: `contract-capabilities.ts` (a `Symbol.for('prisma.orm.postgres.contractsWithDefaultRequiredCapabilities')` registry), `config/required-capabilities-not-listed.ts`. The PSL side's record of sources given no list is already shared (`packages/2-sql-family/2-authoring/contract-psl/src/sources-given-no-capabilities.ts`).

**11. `prisma orm init`.** `9-facade/src/init/init-contribution.ts:31-41` has no `contractEntry`, so init writes `contract: './…'` as a bare path (the template is `9-facade/src/init/init-quick-reference.md:39-48`). `9-facade/src/init/templates.ts` writes `defineContract({}, …)` (lines 38-39 and 84) with no list. There is no `serverRequirement` or `probe` (SQLite has no server).
To match: add `default-required-capability-lists.ts`, a `RequiredCapabilitiesList` renderer, `config/contract-entry-nodes.ts` and a `contractEntry` hook, and put the list into both starter templates. Test: `9-facade/test/init/init-contribution.test.ts`.

### Emit

**12. Every place the adapter's list enters a contract today.**
1. The control stack's `capabilities` is the union of the target's and the adapter's declared keys (`packages/1-framework/1-core/framework-components/src/control/control-stack.ts:775-778`). It reaches the PSL source as `context.capabilities` (`packages/1-framework/3-tooling/cli/src/control-api/operations/load-contract-source.ts:338`), which `prismaContract` joins with the author's list (`packages/2-sql-family/2-authoring/contract-psl/src/provider.ts:116-119`). The same stack value feeds the language server (`1-framework/3-tooling/language-server/src/config-resolution.ts:129`) and PSL binding (`1-framework/2-authoring/psl-parser/src/bind-psl-schema.ts:28`).
2. `enrichContract` joins the target's and adapter's declared keys into every emitted contract (`1-framework/3-tooling/cli/src/control-api/contract-enrichment.ts:85-111`), called from `control-api/client.ts:769` and `control-api/operations/validate-loaded-contract.ts:27`.
3. The TypeScript `defineContract` passes `adapter` (point 6), joined by `contract-lowering.ts:1427-1433`, typed by `contract-types.ts:115-119`.
4. `buildContract` adds the target's keys (`contract-ts/src/build-contract.ts:539-546`); SQLite's target declares none.
5. `packages/3-targets/sqlite/2-adapter/prisma-tables.config.ts` emits the `_prisma` space contract with the plain adapter, so `1-target/src/contract.json:388-400` carries the full list. PostgreSQL's equivalent passes `requiredCapabilities: ['db.checkConstraint', 'db.scalarList']` (`postgres/2-adapter/prisma-tables.config.ts`). SQLite's config would need its own list.
Once the adapter declares nothing, routes 1 to 3 add nothing and need no code change.

The PSL interpreter gates `@@check` on `db.checkConstraint` in that joined list (`contract-psl/src/interpreter.ts:1013`, fed by line 2843). SQLite does not provide it today, so `@@check` is refused. Under the new design it is refused unless the author lists the key, and signing then refuses the key because no SQLite version provides it.

### Signing

**13. The hook.** SQLite's control target descriptor (`1-target/src/core/migrations/control-target.ts:55-103`) does not implement `databaseCapabilitiesNotProvided`, so the family passes `undefined` (`packages/2-sql-family/9-family/src/core/control-instance.ts:618-621, 972`). SQLite's own verify for the runner passes `databaseCapabilitiesNotProvided: undefined` explicitly (`1-target/src/core/migrations/diff-database-schema.ts:70`). PostgreSQL's runner verify does not pass the hook either; its runner checks before running (point 15).
The version is not read. Introspection (`2-adapter/src/core/control-adapter.ts:648-808`) reads `sqlite_master` and `PRAGMA` rows and returns the shared family node `SqlSchemaIR({ tables })` (line 805). `SqlSchemaIR` (`packages/2-sql-family/1-core/schema-ir/src/ir/sql-schema-ir.ts:8-11, 28-58`) has only `tables` and `annotations`, and MySQL uses it too (`packages/3-targets/mysql/1-mysql/2-adapter/src/core/migrations/introspection.ts`). SQLite has no root node of its own, unlike `PostgresDatabaseSchemaNode` with `serverVersionNumber`.
To match: read `SELECT sqlite_version()` in `introspect` and keep it on the root node. Either SQLite gets its own root node (subclass of `SqlSchemaIR`), or `SqlSchemaIR` gains an optional version field (a family change that MySQL then shares). The root is rebuilt in three more places that would drop the value unless they carry it: `1-target/src/core/migrations/working-schema.ts:159`, `issue-planner.ts:576` (an empty schema) and `diff-database-schema.ts:168` (`sqliteActualSchema`). 34 `new SqlSchemaIR(` calls in SQLite tests build roots by hand. Then implement the hook in `control-target.ts`, with a SQLite version of `postgres/1-target/src/core/database-capabilities-not-provided.ts`.

**14. Findings and messages.** All framework and family code; nothing SQLite-specific exists. The text names the database and version (PostgreSQL: "PostgreSQL 15.4"); SQLite would report "SQLite 3.53.4".

**15. Runner check.** SQLite's runner has a natural place. `execute` (`1-target/src/core/migrations/runner.ts:222-262`) calls `ensureNoSpaceDeclaresReservedTable` at line 235 and reads `PRAGMA foreign_keys` before opening the transaction; `executeInTransaction` (line 264) checks database policies before `executeSpaces` (line 303). A check that reads the version once and checks every space's destination contract fits after line 235, before anything changes the database, like PostgreSQL's `ensureDatabaseProvidesCapabilities` (`postgres/1-target/src/core/migrations/runner.ts:372, 900-920`). `createSqliteMigrationRunner` would take the table as a parameter for tests, as PostgreSQL's does (`runner.ts:192-198`).

### Client

**16. Runtime keeps the contract's list.** Already true for SQLite; the runtime does not merge component lists (`9-facade/test/sqlite.extensions.test.ts:38-55`).

**17. Connection check.** The run-time check already runs for SQLite: `sql-runtime.ts:394-398` calls `warnOfCapabilitiesNotProvided` with `adapter.profile` and the driver instance. It passes today because the adapter's profile carries `conn.interactiveTransactions` (`2-adapter/src/core/adapter.ts:97`); `9-facade/test/stack-capabilities.test.ts` pins that. After the move, the driver instance must carry the key (point 2), or every SQLite client warns.
There is no compile-time check. `sqlite()` takes `SqliteOptions<TContract, TCollections>` (`9-facade/src/runtime/sqlite.ts:188-195, 214-217`) with no `StackProvides` intersection. To match: add `runtime/stack-capabilities.ts` with `SqliteStackProvides` over `typeof sqliteAdapter` and `typeof sqliteDriver` (runtime descriptors), as `postgres/9-facade/src/runtime/stack-capabilities.ts`, and intersect it into the `sqlite()` parameter (PostgreSQL: `postgres/9-facade/src/runtime/postgres.ts:94`). The driver's runtime descriptor needs the literal type of its list for that, as PostgreSQL's has (`postgres/3-driver/src/exports/runtime.ts:179-180`).

## The adapter's keys, and who should declare each

`2-adapter/src/core/capabilities.ts:3-15`:

| Key | Fact about | Should be declared by | In SQLite since | Read by code? |
| --- | --- | --- | --- | --- |
| `conn.interactiveTransactions` | the connection | driver | n/a | yes (`transaction()`) |
| `db.foreignKeys` | the library | target table | 3.6.19 | no reader found |
| `db.insertOnConflictSkip` | the library | target table | 3.24 (`ON CONFLICT DO NOTHING`) | yes |
| `db.insertOnConflictTarget` | the library | target table | 3.24 | yes |
| `db.insertOnConflictWithoutTarget` | the library | target table | 3.24 for `DO NOTHING`; 3.35 for `DO UPDATE` without a target | yes |
| `db.jsonAgg` | the library | target table | JSON functions built in by default from 3.38 | yes |
| `db.jsonAggWithoutTruncation` | the library | target table | always | yes |
| `db.limit` | the library | target table | always | no reader found |
| `db.orderBy` | the library | target table | always | no reader found |
| `db.outerReferencesInDerivedTables` | the library | target table | long-standing | yes |
| `db.returning` | the library | target table | 3.35 | yes |

"No reader found": a search of `packages/` outside tests finds `db.orderBy`, `db.limit` and `db.foreignKeys` only in the SQLite, MySQL and MariaDB adapter lists and in emitted contracts. PostgreSQL's table (`postgres/1-target/src/core/server-version.ts:7-27`) lists none of the three. Whether SQLite's table keeps them is a choice; dropping them changes every SQLite contract's list and profile hash, which this change does anyway.

The feature versions above are from SQLite's release history as I know it, not from this repository; the README only states 3.35 for `RETURNING` (`2-adapter/README.md:151`).

## Drivers

One driver: `@internal/driver-sqlite` (`packages/3-targets/sqlite/3-driver`), on `node:sqlite`'s `DatabaseSync` (`3-driver/src/sqlite-driver.ts:1`). It provides interactive transactions: `SqliteConnectionImpl.beginTransaction` runs `BEGIN` (lines 118-129), with savepoints for nested ones (line 166). No other SQLite driver exists in the code. `2-adapter/D1-Support-Plan.md` plans a Cloudflare D1 driver that would not provide interactive transactions; it is not built.

## Versions

- No minimum SQLite version exists in code, docs or tests: no constant, no check, no `sqlite_version()` call anywhere.
- The library is the one Node bundles (`node:sqlite`). Every SQLite package and the root require Node 24 or later (`package.json:113`, `packages/3-targets/sqlite/*/package.json` `engines.node`). `.tool-versions` pins Node 24.22.0, which bundles SQLite 3.53.4 (checked with `process.versions.sqlite`). Node 24.0.0 bundled roughly 3.49 (from memory; to confirm against Node's release notes).
- Two tests name the version they probed: "SQLite 3.53" in `4-codec-testkit/test/aggregate-conformance.integration.test.ts:24` and `1-target/src/core/aggregates.ts:4`.
- Prisma's own tables need SQLite 3.38, for the `->` operator (`2-adapter/D1-Support-Plan.md:26`; `->>` is used in `1-target/src/core/migrations/operations/stored-values.ts:176`). The planner emits `DROP COLUMN` (3.35, `operations/columns.ts:31`) and `RENAME COLUMN` (3.25, `operations/columns.ts:121`). So 3.38 is the oldest version the code works on today, and every key in the list is there by then.
- No capability differs between supported versions. One row would cover every version a supported Node bundles.
- Granularity: SQLite's major is always 3, and features arrive in minor releases (3.24, 3.35, 3.38). The natural key is the minor version, as a number such as `3035000` (SQLite's own `SQLITE_VERSION_NUMBER` form: major×1000000 + minor×1000 + patch) or a pair. ADR 335's Consequences anticipate this case: "A target whose features arrive in patch releases exports a function that returns a version's list in place of a name per version." A name per row (`sqlite3_38`, …) would work for a short table, but SQLite has many minors and a supported range that moves with Node.

## Tests, fixtures, examples and emitted contracts that would change

Emitted contracts carrying the adapter's list (each a `contract.json` plus `contract.d.ts`; 35 tracked files hold `db.foreignKeys` outside MySQL and MariaDB):
- `packages/3-targets/sqlite/1-target/src/contract.{json,d.ts}` (the `_prisma` space) and its snapshot `1-target/migrations/snapshots/9f8c1b9e…/contract.{json,d.ts}` (the directory name is the storage hash, which capabilities do not change; the profile hash inside does).
- `packages/3-targets/sqlite/1-target/test/fixtures/sqlite-contract.json` (and its `.d.ts`).
- `examples/prisma-8-demo-sqlite/src/prisma/contract.{json,d.ts}`; its source `examples/prisma-8-demo-sqlite/prisma/contract.ts` and `prisma.config.ts` would gain the list.
- `test/e2e/framework/test/sqlite/fixtures/generated/`.
- `test/integration/test/`: `contract-parity/fixtures/sqlite/generated`, `planner-golden/fixtures/sqlite/generated`, `enum-members/_fixture-sqlite/generated`, `ports/prisma/functional/driver-adapters-validate-active-provider/_fixture/sqlite/generated`, `sql-orm-client/fixtures/{boolean,connect-without-returning,decimal,integer-representation,without-returning}-sqlite/generated` (2 files each), and `authoring/parity/default-date-time-sqlite/expected.contract.json`, `authoring/preset-replacements/expected/sqlite.contract.json`.
- Not changing: the `test/integration/test/upgrade-instructions/**/sqlite*` before/after fixtures hold older formats without these keys.

Sources and configs: 52 tracked files import SQLite's `defineContract` (40 in `test/integration/test/`, 7 in `test/e2e/framework/`, 1 example, plus facade and public-package files); 20 import SQLite's `defineConfig` (13 in `test/integration/test/`). With a stopgap default they keep working and warn at emit; without one, each needs a list.

Tests that pin today's behaviour:
- `2-adapter/test/capabilities.unchanged-within-a-major.test.ts` (pins the adapter list; becomes a pin of the table rows and the driver list).
- `2-adapter/test/adapter.test.ts:97-126` (profile and descriptor carry the list, including the one-query include keys).
- `2-adapter/test/select-locking.test.ts:75-76`.
- `9-facade/test/stack-capabilities.test.ts` (expects `defineContract({})` to require `conn.interactiveTransactions`).
- `9-facade/test/contract-builder/define-contract.test-d.ts:8-9`, `9-facade/test/config/define-config.ready-config.types.test-d.ts`, `9-facade/test/init/init-contribution.test.ts`.
- `test/integration/test/sql-orm-client/without-returning-sqlite.test.ts:4-52` and `connect-without-returning-sqlite.test.ts`, with their fixtures' `prisma.config.ts`: they remove `db.returning` and `db.insertOnConflictTarget` by filtering `sqliteAdapterCapabilities` and overriding the adapter in the config. Under the new design they would write a filtered list in the contract entry instead.
- `test/integration/test/contract-parity/capabilities.test.ts:29-50` (compares source and emitted lists for two SQLite fixtures).
- `test/integration/test/authoring/parity/ts-psl-parity.real-packs.test.ts` (builds a SQLite control stack with the adapter, lines 46-49, 144-167).
- About 38 SQLite tests build contracts by hand with `requiredCapabilities: []`; they need no change.
- `packages/2-sql-family/1-core/contract/test/fixtures/hash-rules/sqlite.json:88` holds the list as a hash input fixture; it need not change.

Docs that describe today's SQLite behaviour: `docs/reference/capabilities.md:3, 24, 115-121` (line 24 also says "no client check runs yet", which is not true: the SQL runtime check runs for SQLite), `2-adapter/README.md:142-160`, ADR 335's Consequences, `upgrade-instructions/pending/required-capabilities-renamed/{app,extension}/instructions.md`, `upgrade-instructions/pending/contract-hash-inputs/app/instructions.md:64`.

## What makes copying the PostgreSQL design hard or ambiguous

1. **The "database" is a library inside the client process, not a server.** PostgreSQL's version belongs to the server, the same whoever connects. SQLite's capabilities come from the SQLite library linked into whichever process opens the file, here Node's bundled copy. The file itself has no version that limits features. So `db sign` checks the CLI's Node, and the application may run another Node with another SQLite. Signing then proves little about the app. The ADR rejects reading capabilities at connect time because of a query per start on serverless; for SQLite, `sqlite_version()` is a local call with no network cost, so a runtime check of `db.` keys would be cheap and would check the process that matters. This is a design question, not a copy.
2. **Where the version comes from is not fixed by the Node version.** Node can be built against the system SQLite (`--shared-sqlite`, as some Linux distributions do), so Node 24 does not guarantee a SQLite floor. The table's first row would be a Prisma choice (3.38 is what the code needs today), not something Node enforces.
3. **The version is only available as text through SQL.** `sqlite_version()` returns `'3.53.4'`; there is no SQL function for the numeric `SQLITE_VERSION_NUMBER`. ADR 335 says PostgreSQL's adapter "reads the version as the number `server_version_num`, never from display text". SQLite's text has a fixed dotted form, so parsing it is safe, but it departs from that sentence. `node:sqlite` exposes the number only as `process.versions.sqlite` (text too).
4. **No root schema node of SQLite's own.** SQLite introspects into the family's shared `SqlSchemaIR`, also used by MySQL. Holding the version means either a SQLite root node or a family change, and four places that rebuild the root must carry it (point 13).
5. **Version granularity.** Majors do not help (always 3). Minors work, but there are many, and the supported range follows Node. Per-row export names (`postgres15`…) do not map cleanly; ADR 335 suggests a function for this case. Which one is a design choice.
6. **All versions are equal today, and three keys have no reader.** The table would have one distinct row. `db.orderBy`, `db.limit` and `db.foreignKeys` are declared but read by nothing, and PostgreSQL's table dropped them. Keeping or dropping them is open.
7. **Shared stopgap and validation code lives in the PostgreSQL facade.** `requiredCapabilitiesFor`, the default list, its warning and the record of defaulted contracts are PostgreSQL-private (point 9, 10). Copying them into SQLite duplicates them; moving them changes PostgreSQL's code.
8. **The `_prisma` space needs its own list.** Its config passes no list today. Under the new design it needs one written by hand, as PostgreSQL's does, and its profile hash changes.
9. **Future D1 driver.** A second driver without interactive transactions is planned. The driver-declares-`conn.` rule fits it, and the compile-time check would then need one stack type per driver.
