# MySQL and MariaDB against the PostgreSQL capability design

Read for this map: `wip/mozart/pg-reference.md`, `docs/architecture docs/adrs/ADR 335 - A contract lists the capabilities it requires.md` (in full), `docs/architecture docs/adrs/ADR 222 - Version support policy.md`, `docs/architecture docs/adrs/ADR 325 - MariaDB is its own target that extends the MySQL target.md` (capability and version parts), `docs/reference/capabilities.md`, `projects/capabilities-by-database-version/{plan,deferred,spec}.md` (MySQL lines), and the code cited below. Paths are relative to the repository root, branch `tml-capabilities-provided-apart` (equal to origin/main at af32d5340a). `M` below stands for `packages/3-targets/mysql`.

## Summary

- Today MySQL and MariaDB follow the release-candidate model that ADR 335 describes as "other targets": the **adapter** declares one fixed list holding both `db.` and `conn.` keys, and emit writes that list into every contract. The author cannot write a list: the facades' `defineContract` omits `requiredCapabilities` from its input type, and the config takes the contract as a plain path string.
- No component reads the server version. No minimum-version constant exists. No signing check, no runner check.
- The runtime connection check (point 17, run time) already runs for both, because their runtime extends `SqlRuntimeBase`. It passes only because the adapter declares `conn.interactiveTransactions`. There is no compile-time check.
- MariaDB reuses MySQL's factories for every component (control target, control adapter, runtime adapter, drivers, `defineContract`, `defineConfig`, client). Most changes therefore land once in MySQL's factories, with a MariaDB-specific table and names passed in.

## The keys declared today

`M/1-mysql/2-adapter/src/core/capabilities.ts:4-14`, `mysqlAdapterCapabilities` (doc comment says "a MySQL 8.4 server"):

| Key | Kind | Who should declare it, following PostgreSQL |
| --- | --- | --- |
| `conn.interactiveTransactions` | connection | MySQL driver (`M/1-mysql/3-driver`), shared by MariaDB's driver |
| `db.defaultInInsert` | database | MySQL target table, by version |
| `db.enums` | database | MySQL target table |
| `db.foreignKeys` | database | MySQL target table |
| `db.jsonAgg` | database | MySQL target table |
| `db.jsonAggWithoutTruncation` | database | MySQL target table (see ambiguities) |
| `db.limit` | database | MySQL target table |
| `db.orderBy` | database | MySQL target table |
| `db.outerReferencesInDerivedTables` | database | MySQL target table |

`M/2-mariadb/2-adapter/src/core/capabilities.ts:4-12`, `mariadbAdapterCapabilities` (doc comment says "a MariaDB 10.11 server"): the same list without `db.jsonAggWithoutTruncation` and `db.outerReferencesInDerivedTables`. So MariaDB differs from MySQL by two `db.` keys; the `conn.` key is the same.

Neither list has `db.returning`, `db.lateral`, `db.insertOnConflict*`, `db.distinctOn`, `db.checkConstraint`, the lock keys or `db.scalarList`, all of which PostgreSQL's table has.

Four MySQL keys are read by nothing. I searched all non-test source under `packages/` for `db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums` (as literals and as `${DATABASE}.…`): they appear only in the MySQL, MariaDB and SQLite adapter lists. The keys code reads are `db.defaultInInsert`, `db.distinctOn`, `db.insertOnConflictTarget`, `db.returning`, `db.checkConstraint`, `db.scalarList`, `db.jsonAgg`, `db.jsonAggWithoutTruncation`, `db.outerReferencesInDerivedTables` and `conn.interactiveTransactions` (for example `packages/3-extensions/sql-orm-client/src/include-strategy.ts:12-13`, `packages/3-extensions/sql-orm-client/src/collection-contract.ts:1027`). PostgreSQL's table does not list those four keys.

The adapter list is pinned by hand-written tests: `M/1-mysql/2-adapter/test/capabilities.unchanged-within-a-major.test.ts:5-20` and `M/2-mariadb/2-adapter/test/capabilities.unchanged-within-a-major.test.ts`.

## Supported server versions today

- **No version constant exists** in any MySQL or MariaDB package (searched for `MIN_`, `VERSION`, `server_version`, `VERSION()`, `@@version`). PostgreSQL has `POSTGRES_MIN_SERVER_VERSION` and `POSTGRES_NEWEST_VERSION`.
- **Docs:** `packages/9-public/@prisma/orm-mysql/README.md:28` "supports MySQL 8.4 and later". `packages/9-public/@prisma/orm-mariadb/README.md:30` and `packages/9-public/@prisma/orm-target-mariadb/README.md:9` "MariaDB 10.11 and later". ADR 222's table of floors (lines 23-24, 81) lists only PostgreSQL and MongoDB; it has no MySQL or MariaDB floor.
- **CI and local images:** `mysql:8.4` (`.github/workflows/ci.yml:248,331,509`, `.github/workflows/integration.yml:36`, `docker-compose.yaml:11`); `mariadb:10.11` (`.github/workflows/ci.yml:259,342`, `docker-compose.yaml:24`). Only one version of each runs.
- **Measurements:** `docs/reference/mysql-mariadb-scalar-column-behaviour.md:3` (MySQL 8.4.13, MariaDB 10.11.19). One comment names MariaDB 11.4 (`M/2-mariadb/2-adapter/src/core/sql-renderer.ts:8`, about `VALUES(column)`).
- **Differences between supported versions:** the code has none. Each target has one list, described as true of 8.4 and of 10.11. No test or measurement covers MySQL 9.x or MariaDB 11.x. So whether any `db.` key differs between, say, MariaDB 10.11 and 11.4 or 11.8 is not recorded anywhere in the repository.

## Does introspection read the version today?

No. `M/1-mysql/2-adapter/src/core/migrations/introspection-queries.ts:11-85` reads five `information_schema` queries (tables, columns, statistics, table constraints, foreign keys). MariaDB's reader (`M/2-mariadb/2-adapter/src/core/migrations/catalog.ts:148-160`) runs the same queries plus a check-constraint query. `MysqlControlAdapter.introspect` (`M/1-mysql/2-adapter/src/core/migrations/control-adapter.ts:268-288`) returns `buildMysqlSchemaIR(...)`, which returns the **family's generic** `SqlSchemaIR` (`M/1-mysql/2-adapter/src/core/migrations/introspection.ts:350-379`). `SqlSchemaIR` (`packages/2-sql-family/1-core/schema-ir/src/ir/sql-schema-ir.ts:8-11,28-46`) has only `tables` and optional `annotations`; it has no version field. PostgreSQL has its own root node, `PostgresDatabaseSchemaNode`, with `serverVersionNumber` (`packages/3-targets/postgres/1-target/src/core/schema-ir/postgres-database-schema-node.ts:14,36,44`), filled at `packages/3-targets/postgres/2-adapter/src/core/control-adapter.ts:866-873`.

What reading it would take:

1. A version reader in the MySQL target (like `packages/3-targets/postgres/1-target/src/core/server-version-number.ts`). MySQL and MariaDB have no integer version variable like `server_version_num`. The reader must parse `SELECT VERSION()` text: MySQL gives `8.4.3`, MariaDB gives text such as `10.11.6-MariaDB-1:10.11.6+maria~ubu2204`. ADR 335 says "never from display text"; that cannot be followed literally here. (The `mariadb` npm package the driver uses also parses the handshake into `connection.info.serverVersion`; the driver reads `connection.info` already, `M/1-mysql/3-driver/src/core/session-settings.ts:50`, but PostgreSQL reads the version with SQL in the adapter, and the hook only sees the schema node.)
2. A place on the schema tree for it. Either a MySQL root node class (as PostgreSQL has; MySQL's differ and verifier currently require `SqlSchemaIR`, `M/1-mysql/1-target/src/core/migrations/diff-database-schema.ts:10,53`), or a field on the family's `SqlSchemaIR`, which SQLite and the family's contract-to-schema code (`packages/2-sql-family/9-family/src/core/migrations/contract-to-schema-ir.ts:467-540`) also build.
3. `introspect` calls the reader and stores the result; a tree derived from a contract stores `undefined`, as PostgreSQL does.

## The 17 points

### 1. Target: what each version provides

Today: nothing. The target's runtime metadata declares `capabilities: []` (`M/1-mysql/1-target/src/core/descriptor-meta-runtime.ts:11`); MariaDB spreads it (`M/2-mariadb/1-target/src/core/descriptor-meta-runtime.ts:16-20`). No table, no range constants, no pin test.

To match: a `mysqlCapabilitiesByVersion` table and `server-version-range` constants in `M/1-mysql/1-target`, and a `mariadbCapabilitiesByVersion` table and constants in `M/2-mariadb/1-target`, each typed `DatabaseCapabilities`, each pinned by a test whose first row is the minimum. The `db.` keys move from the adapter lists into the rows. The table key cannot be an integer major as on PostgreSQL (see ambiguities).

### 2. Driver: what its connection provides

Today: `mysqlDriverDescriptorMetaFor(targetId)` returns `capabilities: []` (`M/1-mysql/3-driver/src/core/descriptor-meta.ts:2-11`). Every MySQL and MariaDB driver descriptor, runtime and control, spreads it: runtime `M/1-mysql/3-driver/src/core/runtime/runtime-driver.ts:33`, control `M/1-mysql/3-driver/src/core/migrations/control-driver.ts:109,154`, MariaDB `M/2-mariadb/3-driver/src/core/migrations/control-driver.ts:6-9` and its runtime driver. The driver instance class `MysqlDriver` (`M/1-mysql/3-driver/src/core/runtime/mysql-driver.ts:613`) has no `capabilities` field. `projects/capabilities-by-database-version/deferred.md:46` records that MySQL's driver declares none because its adapter does.

To match: a `mysqlDriverCapabilities = ['conn.interactiveTransactions']` constant typed `ConnectionCapabilities`, on the runtime descriptor and on the `MysqlDriver` instance; the control driver overrides it with `[]`. One constant serves MariaDB, because MariaDB uses MySQL's driver unchanged (`M/2-mariadb/3-driver/README.md:13`).

### 3. Adapter: nothing

Today: the adapter declares the whole list. Paths into it: `M/1-mysql/2-adapter/src/core/contract-contributions.ts:6-11` (`mysqlAdapterContractContributions.capabilities`), `M/1-mysql/2-adapter/src/core/descriptor-meta.ts:11`, runtime adapter profile `M/1-mysql/2-adapter/src/core/runtime/runtime-adapter.ts:69` and `M/1-mysql/2-adapter/src/core/runtime/mysql-adapter.ts:33,51`. MariaDB: `M/2-mariadb/2-adapter/src/core/contract-contributions.ts:5-8`, `M/2-mariadb/2-adapter/src/core/descriptor-meta.ts:10`, `M/2-mariadb/2-adapter/src/core/runtime/runtime-adapter.ts:7-11`. Exported as `mysqlAdapterCapabilities` / `mariadbAdapterCapabilities` from each adapter's `exports/adapter.ts:1`, and published (`packages/9-public/@prisma/orm-target-mysql/api.txt`, `.../orm-target-mariadb/api.txt`, both `api-breaks.json`, both facades' `api.txt`).

To match: both lists become empty, as `postgresAdapterCapabilities` is.

### 4. Control descriptors: `capabilities: []`

Today: control target `[]` (from runtime meta, above). Control driver `[]` (from `mysqlDriverDescriptorMetaFor`). **Control adapter is not empty**: `M/1-mysql/2-adapter/src/exports/control.ts:10-19` and `M/2-mariadb/2-adapter/src/exports/control.ts:10-19` spread the adapter meta, so they carry the full list. This is the list emit writes into every contract.

To match: both control adapters declare `capabilities: []`, with PostgreSQL's comment; the control driver keeps `[]` explicitly once the shared meta carries the driver's list.

### 5. Facade exports the lists

Today: none. `M/1-mysql/9-facade/src/exports/contract-builder.ts` and `exports/config.ts` export no lists; nor do MariaDB's.

To match: a `contract/contract-capabilities.ts` in each facade exporting one constant per table row and `mysqlDriver` / `mariadbDriver`, from `contract-builder` and `config` (and the public `@prisma/orm-mysql` / `@prisma/orm-mariadb` entries, which re-export these). Names cannot be `mysql8.4`; see ambiguities.

### 6. TypeScript contract

Today: `createMysqlDefineContract` (`M/1-mysql/9-facade/src/contract/define-contract.ts:167-209`) **omits `requiredCapabilities`** from the author's input (`:66-80`, line 71) and passes the adapter's contributions as `adapter` (`:190-192`, `:212-215`). The SQL family's builder then joins the adapter's list into the contract: `packages/2-sql-family/2-authoring/contract-ts/src/contract-lowering.ts:1427-1434` (value) and `contract-types.ts:115-120` (type, `DerivedCapabilities` includes the adapter's keys). MariaDB: `M/2-mariadb/9-facade/src/contract/define-contract.ts:9-15`.

To match: the definition takes `requiredCapabilities` (literal type kept, `const` type parameter), validated by a MySQL copy of `requiredCapabilitiesFor` (with `mysqlError`), passed to `buildBoundContract`; the adapter passed in carries no capabilities. Both targets get it through the shared factory.

### 7. Prisma schema contract (config entry)

Today: `MysqlConfigOptions.contract` is a `string` (`M/1-mysql/9-facade/src/config/define-config.ts:23-34`). `prismaContract(...)` is called with no `requiredCapabilities` (`:105-111`), so the provider uses the control stack's list (`packages/2-sql-family/2-authoring/contract-psl/src/provider.ts:116-119`). MariaDB uses the same factory (`M/2-mariadb/9-facade/src/config/define-config.ts:14-21`).

To match: the contract entry accepts `{ path, requiredCapabilities }` as PostgreSQL's does (`packages/3-targets/postgres/9-facade/src/config/define-config.ts:35-48`), refusing a list on a `.ts` path, and passes the list to `prismaContract`.

### 8. Prisma 7 schema

Today: no `prisma7Schema` in either facade. The init contribution has no `prisma7QuickReference` (`M/1-mysql/9-facade/test/init/init-contribution.test.ts:26` asserts it is undefined). Nothing to change unless MySQL gains Prisma 7 schema support.

### 9. Validation

Today: none; the author cannot write a list. To match: a `requiredCapabilitiesFor` for MySQL and MariaDB raising `CONTRACT.ARGUMENT_INVALID` through `mysqlError` (`M/1-mysql/1-target/src/core/errors.ts` / `M/1-mysql/9-facade/src/errors.ts`). PostgreSQL's is in its facade (`packages/3-targets/postgres/9-facade/src/contract/contract-capabilities.ts:87-116`); it could be shared, but today it calls `postgresError`.

### 10. Release-candidate stopgap

Today: none. If MySQL follows, a missing list would get the newest row plus the driver's list, with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` at emit. ADR 335 states the stopgap promise only for projects using the PostgreSQL package's `defineConfig`. The spec calls MySQL and MariaDB Early Access (`projects/capabilities-by-database-version/spec.md:81`). Whether they need the stopgap is a decision, not something the code answers.

### 11. `prisma orm init`

Today: MySQL's contribution (`M/1-mysql/9-facade/src/init/init-contribution.ts:29-39`) has no `contractEntry`, no `serverRequirement`, no `probe`, no `readme`. Without `contractEntry`, the CLI writes the path string (`packages/1-framework/3-tooling/cli/src/commands/init/init-contribution.ts:115-122`, `.../init/contract-entry.ts:44-51`). The TypeScript starter and sample call `defineContract({}, …)` with no list (`M/1-mysql/9-facade/src/init/templates.ts:31-51,78-116`). **MariaDB has no init at all**: `@internal/mariadb` and `@prisma/orm-mariadb` export no `./init`.

To match: MySQL gains `default-required-capability-lists.ts`, a `RequiredCapabilitiesList` renderer, a `contractEntry`, and templates that write `defineContract({ requiredCapabilities: [...mysqlNN, ...mysqlDriver] }, …)`; `serverRequirement` would come from the new minimum constant. MariaDB would need an init contribution first.

### 12. Emit

Today the adapter's list enters a contract at three points, for both targets:

1. Control stack: `packages/1-framework/1-core/framework-components/src/control/control-stack.ts:775-778` unions the target's and adapter's declared keys into `context.capabilities`; the PSL provider uses it (`packages/2-sql-family/2-authoring/contract-psl/src/provider.ts:116-119`). Also read by `packages/1-framework/2-authoring/psl-parser/src/bind-psl-schema.ts:28` and `packages/1-framework/3-tooling/language-server/src/config-resolution.ts:129`.
2. TypeScript `defineContract` passes the adapter (point 6), and `buildContract` adds the target's list (`packages/2-sql-family/2-authoring/contract-ts/src/build-contract.ts:539-545`; the MySQL target's is empty).
3. `enrichContract` (`packages/1-framework/3-tooling/cli/src/control-api/contract-enrichment.ts:85-94`), called at emit (`.../control-api/client.ts:769`) and when a loaded contract is validated (`.../operations/validate-loaded-contract.ts:21-27`), unions the target's and adapter's declared keys again.

Once the control adapter declares `[]` (point 4) and `defineContract` passes an adapter with no list, all three add nothing, as on PostgreSQL. No framework change is needed.

### 13. Signing hook

Today: MySQL's control target does not implement `databaseCapabilitiesNotProvided` (`M/1-mysql/1-target/src/core/migrations/control-target.ts:50-95`). The hook is not among `ControlTargetKeysMysqlBuilds` (`:29-40`), so a target could pass it through `descriptorMeta`, but it needs the version on the schema node, which does not exist (see "Does introspection read the version"). MariaDB builds its control target with the same factory (`M/2-mariadb/1-target/src/core/migrations/control-target.ts:5-7`).

To match: the factory takes a capabilities table (and uses `descriptorMeta.displayName`, already `'MySQL'` / `'MariaDB'`) and implements the hook from it, as `packages/3-targets/postgres/1-target/src/exports/control.ts:73-79` does. The family already calls the hook during `verifySchema` (`packages/2-sql-family/9-family/src/core/control-instance.ts:617-621,972`; `.../diff/schema-verify.ts:273-322`).

### 14. Findings are data

Nothing to change in the framework. `DatabaseVersion` is `string | number` (`packages/1-framework/1-core/framework-components/src/control/database-capabilities-not-provided.ts:5-6`), so `8.4.3` or `10.11.6` print fine; `version-not-read` takes the query text (`SELECT VERSION()`). The MySQL target needs its own version-comparison function (PostgreSQL's `database-capabilities-not-provided.ts` works on the integer `server_version_num`).

### 15. Runner check

Today: no check. `MysqlMigrationRunner.execute` (`M/1-mysql/1-target/src/core/migrations/runner.ts:102-123`) takes the signature lock, then checks database policies (`:112-118`), then applies spaces one at a time (`:130-160`). That is the place: before `#applySpaces`, after (or, as PostgreSQL does, before) the lock, read the version once and check every space's `destinationContract.requiredCapabilities`, failing with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` and `withDatabaseUnchanged(..., true)`. The factory `createMysqlMigrationRunner(family)` (`:544-548`) would take the table, as `createPostgresMigrationRunner(family, capabilitiesByVersion)` does (`packages/3-targets/postgres/1-target/src/core/migrations/runner.ts:194-198`). `executeOnConnection` (`:126-128`) is not checked on PostgreSQL either.

### 16. Runtime keeps the list as it is

Already true: the runtime does not merge stack capabilities into the contract. MySQL features gate on the contract's list through shared code (for example the include strategy). A MySQL contract that leaves out `db.jsonAgg` gets per-relation includes, as on PostgreSQL. No change.

### 17. Connection check

Run time: already runs. `MysqlRuntimeImpl` extends `SqlRuntimeBase` (`M/1-mysql/9-facade/src/runtime/mysql-runtime.ts:3,16`), which calls `warnOfCapabilitiesNotProvided` (`packages/2-sql-family/5-runtime/src/sql-runtime.ts:128,394`). It passes today because the runtime adapter's profile lists `conn.interactiveTransactions`. After the move it passes only if the driver descriptor and the `MysqlDriver` instance carry the driver's list (point 2). Tests: `M/1-mysql/9-facade/test/runtime/stack-capabilities.test.ts`, `M/2-mariadb/9-facade/test/runtime/stack-capabilities.test.ts`.

Compile time: none. `MysqlClientFactory` (`M/1-mysql/9-facade/src/runtime/mysql.ts:241-246`) takes `MysqlOptions` only, with no `& StackProvides<…>` as `postgres()` has (`packages/3-targets/postgres/9-facade/src/runtime/postgres.ts:94`). The factory is generic over the target id, and `createMysqlClient` (`:251-…`) receives the adapter and driver as values typed by broad descriptor types. A `MysqlStackProvides` would need the concrete adapter and driver types of each target to reach `MysqlClientFactory`'s type, for `mysql` (`:522-527`) and `mariadb` (`M/2-mariadb/9-facade/src/runtime/mariadb.ts:68-73`).

## What would change: tests, fixtures, examples, emitted contracts

Emitted contracts, each with a sibling `contract.d.ts` (11 pairs):

- Current (6): `examples/prisma-8-demo-mysql/src/prisma/`, `examples/prisma-8-demo-mariadb/src/prisma/`, `M/1-mysql/9-facade/test/fixtures/generated/`, `M/2-mariadb/9-facade/test/fixtures/generated/`, `M/3-live-tests/test/fixtures/mysql/generated/`, `M/3-live-tests/test/fixtures/mariadb/generated/`. These hold today's adapter lists (9 keys MySQL, 7 MariaDB). They change only if the author's list differs from the adapter list (for example if the four unread keys are dropped, or the `conn.` key is left out); the profile hash moves with any change.
- Migration snapshots (5): `examples/prisma-8-demo-mysql/migrations/snapshots/{51b96fc3…,747829…,ea6044…}/` and `examples/prisma-8-demo-mariadb/migrations/snapshots/{51b96fc3…,747829…}/`. They already hold older lists (4 to 8 keys), so they are history and need not change.

Configs that would write a list (7): `examples/prisma-8-demo-mysql/prisma.config.ts`, `examples/prisma-8-demo-mariadb/prisma.config.ts`, `M/1-mysql/9-facade/test/fixtures/prisma.config.ts`, `M/2-mariadb/9-facade/test/fixtures/prisma.config.ts`, `M/3-live-tests/test/fixtures/mysql/prisma.config.ts`, `M/3-live-tests/test/fixtures/mariadb/prisma.config.ts`, `test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys/prisma.config.mysql.psl.ts`. Plus `test/integration/test/upgrade-instructions/mysql-scalar-convenience-types/detection.test.ts` and `M/2-mariadb/9-facade/test/contract-target.test.ts`, which name the config module.

TypeScript `defineContract` callers that would add a list: 18 test files under `M/` (`grep -rl "defineContract(" M --include='*.ts'` outside `src/`), among them `M/1-mysql/9-facade/test/example-contract.ts`, `test/migrations/contracts.ts`, `M/2-mariadb/9-facade/test/fixtures/{example-contract,mysql-contract}.ts`; plus 4 declaration-emit fixtures `packages/9-public/@prisma/orm-framework/test/fixtures/declaration-emit/sources/{mysql,mariadb,index-type-mysql,index-type-mariadb}.ts`.

Tests that assert today's capability placement (13): `M/1-mysql/2-adapter/test/{capabilities.unchanged-within-a-major,control-adapter,runtime-adapter}.test.ts`, `M/2-mariadb/2-adapter/test/{capabilities.unchanged-within-a-major,descriptor,runtime-adapter}.test.ts`, `M/1-mysql/9-facade/test/{example-contract,namespace-refusal}.test.ts`, `M/2-mariadb/9-facade/test/{define-contract,config}.test.ts`, both `test/runtime/stack-capabilities.test.ts`, `M/3-live-tests/test/contracts-agree.test.ts`. `M/1-mysql/1-target/test/migrations/fixtures.ts:69` builds contracts with `requiredCapabilities: []`. The init test `M/1-mysql/9-facade/test/init/init-contribution.test.ts` would change with the templates. New tests would be needed for the tables, the version reader, the hook and the runner (`M/1-mysql/1-target/test/migrations/runner*.test.ts`, the introspection live tests).

Docs: `docs/reference/capabilities.md:3,24,115-128` (its line 24 also says "no client check runs yet" for these targets, which is already untrue), ADR 222's floor table, ADR 335's "Other targets" paragraph, the adapter and facade READMEs under `M/`, `packages/9-public/@prisma/orm-{mysql,mariadb,target-mysql,target-mariadb}` READMEs, `api.txt` and `api-breaks.json`, `skills/prisma-8/references/contract.md`.

## What makes copying the PostgreSQL design hard or ambiguous

1. **No integer version.** MySQL and MariaDB have no `server_version_num`. The version must be parsed from `VERSION()` text, against ADR 335's "never from display text". MariaDB's text carries a `-MariaDB…` suffix. MySQL-compatible services (Aurora, PlanetScale/Vitess, TiDB) report MySQL-like text that may not match the real feature set; nothing in the repository says whether they are supported.
2. **Version rows are not integer majors.** MySQL 8.0 and 8.4 are both major 8; MySQL's line is LTS releases (8.4) plus "innovation" releases (9.x). MariaDB's LTS releases are 10.11, 11.4, 11.8. The table key is a release series such as `8.4` or `10.11`, and export names cannot contain a dot (`mysql8_4`? `mysql84`? `mariadb10_11`?). ADR 335 also says a target "whose features arrive in patch releases exports a function" instead; MySQL 8.0 added features in patch releases (for example `LATERAL` in 8.0.14), though 8.4 LTS is not meant to.
3. **No floor and no newest version are recorded.** ADR 222 sets none for MySQL or MariaDB; the READMEs say "8.4 and later" and "10.11 and later"; CI runs only those two. Choosing the rows (is MySQL 9.x a row? MariaDB 11.4 and 11.8?) and the newest version for `init` and the stopgap needs a decision and, by ADR 222, CI coverage for each row's floor.
4. **No measured differences between versions.** Every list is described as true of 8.4 or 10.11 only. Rows for other versions would either copy the floor row (as PostgreSQL's four rows are equal) or need new measurements.
5. **MariaDB shares MySQL's code.** The table, the hook, the runner check and the version reader live in MySQL's factories and must take MariaDB's table and name as parameters. The version reader is shared, and the hook should probably refuse a MariaDB-target stack that reaches a MySQL server (and the reverse); nothing checks that today, and the finding kinds in the framework have no "wrong server" kind.
6. **Schema tree has nowhere to put the version.** MySQL uses the family's generic `SqlSchemaIR`. Either MySQL gets its own root node (a larger change to its differ and verifier) or the family node gains a field that SQLite also carries.
7. **Some `db.` facts depend on the SQL the adapter writes.** `db.jsonAggWithoutTruncation` holds on MySQL because the renderer adds a `SET_VAR(group_concat_max_len = …)` hint (visible in `M/3-live-tests/test/__snapshots__/rendered-statements.test.ts.snap`), which MariaDB lacks. It is still a fact about the server (MariaDB has no such hint), so it fits the target table, but it is the case closest to an adapter fact.
8. **Four keys are read by nothing** (`db.limit`, `db.orderBy`, `db.foreignKeys`, `db.enums`). Keeping them in the table keeps today's profile hashes for authors who copy the row; dropping them makes MySQL's vocabulary match PostgreSQL's. Either way, a test pins the row.
9. **MySQL's own refusals are not capabilities.** ADR 335 notes `sql_mode` would need a new finding kind; the driver already rewrites the session's `sql_mode` (`M/1-mysql/3-driver/src/core/session-setup.ts:1-13`), and the facade READMEs list server settings (binlog format, `session_track_system_variables`) that no capability expresses. These are out of scope for copying the design but will come up.
10. **The stopgap and init.** Whether MySQL and MariaDB (Early Access) get the release-candidate default and warning, and MariaDB's missing `init`, are decisions the code does not settle.
