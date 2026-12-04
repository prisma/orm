# Implementation notes: provided capabilities kept apart from required ones

## Phase 1: the framework, the SQL family and PostgreSQL

### Temporary steps that phase 2 replaces

- **MySQL, MariaDB and SQLite keep today's contracts by passing the adapter's list as the author's list.** The framework no longer adds the adapter's list to a contract, so each facade passes its adapter's current list itself, everywhere it builds a contract:
  - `defineContract`: SQLite's passes `sqliteAdapterCapabilities` as `requiredCapabilities`; `createMysqlDefineContract` takes a `requiredCapabilities` option (and a third type parameter `Capabilities`), which MySQL fills with `mysqlAdapterCapabilities` and MariaDB with `mariadbAdapterCapabilities`. The contract's type therefore still lists the adapter's keys.
  - `defineConfig` for a Prisma schema: `MysqlConfigComponents` gains `requiredCapabilities`, which MySQL and MariaDB fill with their adapter's list and pass to `prismaContract`; SQLite's `defineConfig` passes `sqliteAdapterCapabilities`.
  - SQLite's `prisma-tables.config.ts` passes `sqliteAdapterCapabilities` to `prismaContract`, so Prisma's own tables keep their list until decision 13 sets it to `[]`.
  - SQLite configs that use the framework's `defineConfig` with `prismaContract` (the `default-date-time-sqlite` parity config and the CLI journeys' `prisma.config.sqlite.psl.ts`) pass `sqliteAdapterCapabilities`.
  - The two ORM-client fixtures that require less than the adapter's list (`without-returning-sqlite`, `connect-without-returning-sqlite`) used to shrink the control adapter's `capabilities`, which no longer exists. Their configs now replace the facade's contract source with `prismaContract(..., { requiredCapabilities })` holding the shrunk list, so their emitted contracts are unchanged. Phase 2 can write the entry `{ path, requiredCapabilities }` instead.
  - Integration-test sources that load a SQLite Prisma schema through `prismaContract(...).source.load(...)` pass `sqliteAdapterCapabilities` (they received it from the stack before).
  - `sqlContextInput(context, list)` callers on SQLite and MySQL stacks pass the adapter's list, not "the row and driver keys minus the four removed keys" that decision 14 describes: the rows, driver lists and the removal of the four keys arrive in phase 2, and passing the full list now keeps the TypeScript-and-Prisma-schema parity tests comparing equal lists. Phase 2 replaces each with `[...<row>, ...<driver>]`.
  - The runtime adapter descriptors of MySQL, MariaDB and SQLite carry their adapter's current list (`createMysqlRuntimeAdapterDescriptor` takes a `capabilities` option), so the client's connection check sees what it saw before. Phase 2 sets the adapters to `[]` and moves `conn.interactiveTransactions` to the drivers.
- The public exports `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` stay until phase 2 removes them, because the temporary steps above use them.

### Departures from the design, with reasons

- **`sqlContextInput` callers that built their context by hand.** Decision 14 says PostgreSQL callers pass `[]`. Many PostgreSQL tests build a context by hand with `capabilities: ['db.scalarList']` and relied on it to allow scalar lists; they now pass `['db.scalarList']` to `sqlContextInput`. This follows the decision's rule ("pass the keys it received before"), not its shorthand.
- **`SqlSchemaIR.databaseVersion` is declared, and set only when given**, as `annotations` is, so trees built without it carry no own `databaseVersion` property and existing snapshots and `toEqual` assertions are unchanged. Its type is `string | undefined` as the design says.
- **The shared comparison's row lookup uses `reduce`, not `findLastIndex`,** because the repository compiles against ES2022.
- **`defaultRequiredCapabilitiesOfReadySource(config, rebuild, refuse)`** takes the target refusal as a function, so a rebuilt source is refused for another target before the warning wraps it, in the order decision 2 gives. The warning for a rebuilt source reuses `warnWhenRequiredCapabilitiesDefaulted` with a predicate that is always true.
- **The editor test of PostgreSQL's default** used to spy on the inner source's `interpret` and read `context.capabilities`. That member is gone and the rebuilt source is a new object, so the test now interprets a schema through the wrapped source with a real context and checks the contract's list.
- **New public subpaths.** `@internal/sql-contract/required-capabilities` and `@internal/family-sql/contract-entry` are imported by the PostgreSQL facade, which is published separately, so the shell `@prisma/orm-family-sql` publishes them (`publish-surface/src/shells.ts`). Their API report lines are added with the phase's API updates.
- **`ContractInput.adapter`** is typed `{ readonly types?: ComponentMetadata['types'] }`, reusing the framework's type for a component's `types`, rather than a new named type.

### Not done in this phase

- API reports (`api.txt`, `api-breaks.json`) and upgrade instructions are not updated yet (decision 15); the reports change again in phases 2 and 3.
- Docs (decision 16) are not updated yet.

## Phase 2: MySQL, MariaDB and SQLite

Built: decisions 3, 5, 6, 8, 9, 10, 11, 12, 13 and 14, with their tests. Upgrade instructions, API reports and docs (decisions 15 and 16) are phase 3.

### Departures from the design, with reasons

- **The two config-entry refusals live beside `requiredCapabilitiesFor`.** `prismaSchemaPathWithoutCapabilities(path, fix)` and `typescriptContractEntryWithCapabilities(path)` are in `@internal/sql-contract/required-capabilities`, not in each facade, because MySQL, MariaDB and SQLite give the same messages. PostgreSQL's facade keeps its own copy of the second message for now.
- **The list names come from the newest-version constants.** Each facade's `required-capability-lists.ts` builds `mysql8_4`/`mariadb10_11`/`sqlite3_38` from `<DB>_NEWEST_VERSION`, so a new row changes the name the refusal and `init` print in one place.
- **`MysqlClientFactory` takes its adapter and driver types as required type parameters.** A default would let a target built on MySQL forget them and lose the compile-time check silently. `MariadbStackProvides` and `MysqlStackProvides` exist as the design says; `mysql` and `mariadb` get the same check through the factory type.
- **SQLite has no `.mts`/`.cts`/`.tsx` refusal.** It never had one; such a string is a non-TypeScript path to its `defineConfig`, so it gets the Prisma-schema refusal. MySQL and MariaDB keep `typescriptContractNotTs` for an entry or string with those extensions.
- **Tests that pass a variable `.ts` path build it as `` `${resolve(...)}.ts` as const ``,** because the entry type takes a `.ts` string only as the template literal type.
- **The adapters' pin tests ("unchanged within a major") are replaced by `capabilities.test.ts` in each adapter and driver,** which pin the adapter's `[]` and the driver's `conn.interactiveTransactions`; the rows are pinned by `server-version.test.ts` in each target.
- **Example migration snapshots are rewritten.** Decision 14 says migration snapshots are history and keep their lists. `pnpm fixtures:check` runs `migrations:regen:examples`, which rewrites the snapshot of each example's newest migration (its storage hash is the current contract's) with the re-emitted list and profile hash, and fails on any difference. Keeping the old snapshot would fail that check in CI, so the example snapshots `51b96fc…` of `prisma-8-demo-mysql` and `-mariadb` carry the new list. Their storage hashes do not change. SQLite's Prisma-tables snapshot is rewritten as decision 13 says; its `ops.json` and `migration.json` were rewritten only in formatting by the regeneration and are restored.
- **The signing check on SQLite is tested through the family's `verifySchema` against a real database file,** which is what `db sign` and `db verify` call. That the CLI shows no drift advice for this code is the framework's behaviour, already tested for PostgreSQL in the CLI's tests.
- **The SQLite adapter README still names `sqliteAdapterCapabilities`.** Docs are phase 3.

### Acceptance criteria and the tests that show them

Paths are under `packages/3-targets/` unless they start with `test/`.

1. **Value.** `mysql/1-mysql/9-facade/test/config/required-capabilities.test.ts`, `mysql/2-mariadb/9-facade/test/required-capabilities.test.ts` and `sqlite/9-facade/test/config/required-capabilities.test.ts`, "contract emit writes exactly the list the author states … leaving out what the stack provides": the author lists only the version's keys, the driver provides `conn.interactiveTransactions`, and the stored list leaves it out, for a TypeScript and a Prisma schema contract. PostgreSQL's in phase 1.
2. **Types.** Phase 1.
3. **PostgreSQL's stopgap.** Phase 1.
4. **Declarations.** Rows and range constants: `test/server-version.test.ts` in `mysql/1-mysql/1-target`, `mysql/2-mariadb/1-target` and `sqlite/1-target`. Drivers: `test/capabilities.test.ts` in `mysql/1-mysql/3-driver` and `sqlite/3-driver` (descriptor and instance). Adapters: `test/capabilities.test.ts` in `mysql/1-mysql/2-adapter` and `sqlite/2-adapter`; MariaDB's `2-adapter/test/descriptor.test.ts` and `runtime-adapter.test.ts`.
5. **Exports.** `required-capabilities.types.test-d.ts` in each facade: each list is the union of its literal keys, the same from `/contract-builder` and `/config`.
6. **Emit.** The `required-capabilities.test.ts` of each facade: the emitted list is exactly the keys, sorted, for `defineContract` and a Prisma schema entry.
7. **Refusals.** Run time: the `required-capabilities.test.ts` of each facade, every case of decision 10 with its message; the `.mts` refusal in MySQL's `config/create-define-config.test.ts` and MariaDB's `config.test.ts`. Types: the `required-capabilities.types.test-d.ts` of each facade (missing list, path alone, entry without list, `.ts` entry with a list).
8. **Version reading.** Parsing: phase 1's tests of the shared comparison. Introspection: `sqlite/2-adapter/test/control-adapter.test.ts` ("records the version of the SQLite library") and `mysql/1-mysql/2-adapter/test/control-adapter-target.test.ts`. Rebuilt trees: `sqlite/1-target/test/migrations/database-version-kept.test.ts`. Unreadable MySQL text: `mysql/1-mysql/1-target/test/migrations/runner-branches.test.ts` ("refuses a version it cannot read, naming the statement").
9. **Shared comparison.** Phase 1.
10. **Signing and migrating.** SQLite against a real database file: `sqlite/2-adapter/test/migrations/runner.database-capabilities.test.ts` (`db migrate` refused before any change, `db sign`'s verification refused with the `older-than-supported` text, and `unrecognized-capabilities` with the real table). MySQL with a stub server reporting 8.0.36: `mysql/1-mysql/1-target/test/migrations/runner-branches.test.ts`, and the version read inside the lock before anything else in `runner.test.ts`. The signing hook and the runner through each descriptor, with no server: `mysql/1-mysql/1-target/test/migrations/database-capabilities.test.ts` and `mysql/2-mariadb/9-facade/test/database-capabilities.test.ts` (MariaDB 10.6 refused as MariaDB against MariaDB's table, so they fail if MariaDB's descriptor stops passing its table). Against live servers, in CI only: `mysql/1-mysql/9-facade/test/migrations/database-capabilities.live.test.ts` and `mysql/2-mariadb/9-facade/test/database-capabilities.live.test.ts`, which build the descriptor with a table whose only row is 99.0, so the real server is older than the floor; and the real table with `db.notAThing`.
11. **PostgreSQL unchanged.** Phase 2 changes no file under `postgres/`, `packages/1-framework` or the Mongo packages.
12. **Init.** `test/integration/test/cli.init-templates.e2e.test.ts` (the starters emit, with the new profile hashes of the row-and-driver list) and the facades' `test/init` tests.
13. **Client.** Types: the `required-capabilities.types.test-d.ts` of each facade (`conn.notProvided` refused by the client factory and named by `<Database>StackProvides`; a stub driver without interactive transactions named by `StackProvides`). Run time, no warning with the facade's own driver: `runtime/stack-capabilities.test.ts` in MySQL's and MariaDB's facades, `stack-capabilities.test.ts` in SQLite's.
14. **Editor.** `test/integration/test/authoring/lsp-mysql-required-capabilities.integration.test.ts`.
15. **Repository.** `pnpm fixtures:check`; every re-emitted MySQL, MariaDB and SQLite contract keeps its storage hash.

### Not done in phase 2

Phase 3 did each of these.

## Phase 3: records, docs and the phase 2 review

Built: the live MySQL and MariaDB refusal tests, the SQLite fixture without the four removed keys, the upgrade instructions (`upgrade-instructions/pending/required-capabilities-other-sql-databases/`), the API reports, and the docs of decision 16. Fixes from the phase 2 code review: signing and runner tests on MySQL's and MariaDB's descriptors, emit tests that can fail, a refusal for a `contract` that is neither a path nor an entry (`contractNeitherPathNorEntry`), `MariadbContractEntry` exported, `blindCast` in SQLite's control target, the MySQL adapter's doc comment, a test that the list names `init` and the refusals print are the exports, and the runners' loop shared as `checkSpacesDatabaseCapabilities` in the SQL family.

### Departures from the design, with reasons

- **The runner loop is shared, PostgreSQL's is not moved to it.** MySQL's and SQLite's runner checks call `checkSpacesDatabaseCapabilities` from `@internal/family-sql/control`. PostgreSQL's runner keeps its own copy, because acceptance criterion 11 keeps PostgreSQL unchanged in this slice.
- **MariaDB's signing and runner tests are in its facade,** not its target package, because the target package does not depend on the schema tree package and the facade does. Adding the dependency would change the lockfile for a test.
- **`deferred.md` keeps "A driver instance that does not declare its capabilities".** Decision 16 removes it, but only its last sentence (MySQL, MariaDB and SQLite drivers declaring none) was made false by this slice. Its point, that a third-party driver's instance may omit the optional `capabilities` field, still holds. That sentence is removed and the entry kept.
- **The SQLite fixture's profile hash** is recomputed with `computeProfileHash` from `@internal/contract/hashing`, after checking it reproduces the old hash from the old list.
- **The upgrade instructions were checked against the example diffs, not executed.** See "Not done".

## Code review fixes after phase 3

The fixes for the code review and the system-design review of phase 3 (`../reviews/`).

- **Contracts in tests are built with `defineContract`.** MySQL's signing and runner unit test moved from its target package to its facade (`test/migrations/database-capabilities.test.ts`), beside MariaDB's, so both build their contracts with the facade's `defineContract`; the target package has no authoring package to build one with. The live tests pass their list to `defineContract` directly, and SQLite's runner test builds its contract with the family's `buildBoundContract`. The facade test also took over the unreadable-version case from `runner-branches.test.ts`.
- **Departure: `runner-branches.test.ts` keeps its hand-built destination contract,** with the `requiredCapabilities: []` this slice added. Every test in that file builds the whole contract by hand, which predates this slice. Replacing it means adding an authoring package to `@internal/target-mysql`'s dependencies and rewriting the file's fixture, which is outside this slice. The file's own server-version tests, which needed a version, moved to the facade test.
- **`.mts`, `.cts` and `.tsx` contract paths** are refused on SQLite as on MySQL. The refusal (`typescriptContractNotTs`) and the test of the extension (`isOtherTypescriptExtension`) moved into the SQL family, beside the three config refusals, and both facades use them.
- **The config refusals moved** from `@internal/sql-contract/required-capabilities` to `@internal/family-sql/contract-entry` (published as `@prisma/orm-family-sql/family/contract-entry`). `requiredCapabilitiesFor` and `requiredCapabilitiesFix` stay in the core package, because the facades' `defineContract` uses them. `pnpm lint:deps` passes.
- **PostgreSQL's runner** calls `checkSpacesDatabaseCapabilities`. Its failure already carried `databaseUnchanged`, added by the caller, so nothing changes. Its config uses the family's `typescriptContractEntryWithCapabilities`, with the same code, message and meta. The wrapper's parameter is now `required`.
- **`SqlSchemaIR.databaseVersion` is now `databaseVersionText`.** The parsed version in the comparison's input and the label in a finding keep the name `databaseVersion`: their types (`ParsedDatabaseVersion`, a display string in a finding) say which they are.
- **`AdapterContractContributions`** is the named type of `ContractInput.adapter`, exported from `@internal/sql-contract-ts/contract-builder`, a family package; MySQL's `defineContract` uses it.
- **API compatibility** was checked locally for `@prisma/orm-family-sql` only, whose three break records got new fingerprints. `@prisma/orm-mysql` and `@prisma/orm-target-mysql` were not published at the last release's version, so the check cannot install them here; CI checks them.

## Round 5 review fixes

- **The entry point `contract-entry-nodes` is now `contract-entry`** (`@internal/family-sql/contract-entry`, published as `@prisma/orm-family-sql/family/contract-entry`).
- **`describeRefusedValue`** is exported once, from `@internal/sql-contract/required-capabilities`; the family's config refusals import it instead of keeping their own copy.
- **Transactions on MySQL, MariaDB and SQLite are not checked.** No gating was built. The docs now say the driver list states the dependency and that PostgreSQL's client enforces it; `deferred.md` holds the work.
- **The extension guide's detection** gained a pattern for a file that names a control descriptor or pack descriptor type and has a `capabilities:` member. It does not match runtime adapter or driver source files, which name neither type. It does match a few test helpers that compose both kinds; those lead an agent to a section that says runtime descriptors keep the member, so the false match is harmless.
- **The extension guide refers to the app guide's key list in words, not with a link.** Pending instructions are published into a combined file per release under `skills/prisma-8/upgrading/`, where a relative link between the two audiences' files would break.
- **Signing again after an extension's list changes is optional.** `db sign` records the new list in that space's signature, but `db verify` and the client compare only the application space's profile hash (`control-instance.ts`), so no command fails without it. Corrected in round 6.
- **ADR 335's patch-release sentence stays removed,** as asked.

## Round 6 review fixes

- **Detection** now also matches `SqlControl…Descriptor` names. Checked over the 24 built-in `exports/control.ts` files: none matches, because none declares `capabilities` any more; 11 name one of the types.
- **An extension's queries run through the application's client and contract.** The ORM's capability checks read the contract the client was built with (`hasContractCapability` in `collection-contract.ts`), so the application's list decides how queries are written. The extension's list is what signing and the migration commands check for its space.
- **One `db sign` signs every space whose schema matches** (`db-sign.ts`), so the app guide says it also covers extension spaces in the same database.
- **`db update` signs too:** it runs through the same runner, which writes the signature. Both guides now list `db migrate`, `db init` and `db update` as the commands that create a database and sign it.
- **The adapters' old lists** were checked against 98b978b6b6's `src/core/capabilities.ts` in each adapter: each version list plus driver list equals the old adapter list minus `db.enums`, `db.foreignKeys`, `db.limit` and `db.orderBy`.

## Round 7 review fixes

- **An extension built for an earlier release** loads, since its `contract.json` still has a `requiredCapabilities` array, but `db sign` and the migration commands refuse every database for it: its removed keys (`db.limit` and the others) are "unrecognized database capabilities" (`unrecognizedFinding` in `database-capabilities-not-provided.ts`), and the failure names the space. The guides tell applications to upgrade such extensions and authors to raise their peer dependencies.
- **A space whose tables do not match at `db sign`** is reported as failed with its schema differences, and the other spaces are still signed (`db-sign.ts`).
- **`--no-advance-ref` on development databases**: the advice is dropped, since no reason beyond writing nothing into the checkout applies.
