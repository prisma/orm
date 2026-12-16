# Reduce what the GA packages export: plan

The purpose and the rules are in [spec.md](spec.md). The decision for each import path is in [audit.md](audit.md). The audit was last run on 2026-11-27, against `main` after the capabilities change (prisma/orm#31218).

## What the audit found

- **The facades carry most of the removable paths.** `@prisma/orm-postgres` keeps 32 of 167. The other four facades pass on the same platform paths, so they shrink with it.
- **The platform packages lose few paths.** The framework, the SQL family, the PostgreSQL target and the toolchain published 220 paths between them at release 8.0.0-rc.25, and 57 of those go. Counted against `main` when slice 3 merged, they had 227 and lose 58 (framework 74 to 69, SQL family 69 to 54, PostgreSQL target 52 to 27, toolchain 32 to 19): `main` had added the target's `adapter/capabilities` after rc.25, and slice 3 removes it too. Slice 3 found that 11 of the rows kept as "the name for the whole module" passed none of the spec's tests. Almost every other path is imported by another package of ours across a package boundary: a target imports the family, a family imports the framework. Each module is published from exactly one package, so such a path cannot be unpublished.
- **The larger question in the platform packages is names, not paths.** The four GA platform packages export about 3,400 names. A first count finds about 1,700 that nothing outside their own package imports. That count is rough (it misses a type a user must be able to name without our code importing it), so each name needs a decision. This is slice 5 below, and it is not started until the operator has agreed its scope.
- **What generators write today is narrower than what stored files import.** A `contract.d.ts` emitted today imports one facade module, `contract-types`, and a migration file imports `migration`. Files written by earlier release candidates, and the type snapshots stored beside migrations, import `contract/types`, `family-contract/types`, `target/codec-types`, `target/operation-types` and `target/migration`. Those stay, so that stored files keep compiling.
- **Outside products.** Composer imports one facade path that goes (`family-contract/canonicalization-hooks`). The control plane imports four (`adapter/control`, `driver/control`, `target/control`, `driver/runtime`). The `prisma` tool imports only `@prisma/orm-toolchain/cli`, which stays. create-prisma writes only `runtime` and `static`, which stay.

## What every slice carries

- **A record for each break.** The API check (prisma/orm#31217) compares each package with the last release and fails on any break not recorded in the package's `api-breaks.json`. A removed import path is one record (`"export": "*"`, `"test": "path"`); a removed or renamed name is one record per test it fails. The reason says what the user's import changes to.
- **An "API changes" section** in the pull request description, naming each package whose `api.txt` or records changed.
- **Upgrade instructions** under `upgrade-instructions/pending/`, saying what each removed import changes to.
- **The status line below**, updated in the same pull request.

## Slices

Each slice is one pull request.

### 1. The Supabase extension builds on names any user can import

- Contract: [slices/1-supabase-supported-names.md](slices/1-supabase-supported-names.md).
- Status: merged in prisma/orm#31241.

### 2. The facades pass on only what an application uses

- The list of platform paths every facade passes on becomes an explicit list, in `packages/0-shared/publish-surface/src/shells.ts`, matching the audit's "keep" rows. `utils` goes entirely.
- The examples, docs and skills change every import of a removed path. Code that is an extension (the extension packages of the monorepo example, the in-application extension of the demo) imports the platform package. Application code that turns out to need a removed path is a finding to bring back, not something to work around.
- Status: merged in prisma/orm#31256.

### 3. The platform packages publish only the paths in the audit, and nothing published is named "internal"

- The PostgreSQL target, the toolchain, the SQL family and the framework stop publishing the audit's "remove" rows.
- `utils/internal-error` and `InternalError`, `isInternalError` and `isPrismaInternalError` get names without the word. So do `SqlParamRefMutatorInternal`, `MongoParamRefMutatorInternal`, `PreparedStatementInternals` and `SupabaseInternalDb`.
- The SQL family's `SqlRuntimeBase` and `ConnectionProvider` are GA, but slice 1 left their prepared-statement members keyed by `ea_preparedStatementQuery`, `ea_preparedStatementExecute` and `ea_transactionStart`, and typed with `Ea_TransactionStartTarget`. The API check judges a member like its class, so those Early Access names cannot change without a recorded GA break. Before 8.0, either those members get the same Early Access level (the whole extension seam of `SqlRuntimeBase` is below GA), or the names are promoted to GA. Decide from what an outside SQL target needs to subclass `SqlRuntimeBase`; this sits beside the `PreparedStatementInternals` rename.
- Slice 2's upgrade scripts send some imports to platform paths this slice removes or renames, 31 of them, such as `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` and 22 paths of `@prisma/orm-target-postgres`. This slice's upgrade script covers every path those scripts write, and its test takes their output as input. The two scripts run in order, slice 2's first.
- The package `@internal/extension-author-tools` is deleted. Its one tool checks exact versions of `@internal/*` names that no extension lists any more; from release 8.0 version ranges replace exact versions, and the package manager reports a mismatch at install.
- Contract: [slices/3-platform-paths.md](slices/3-platform-paths.md), with what was decided while building.
- Status: Merged in prisma/orm#31276.

### 4. Tickets and pull requests outside this repository

- prisma/prisma-cli: a ticket for the GA release of `@prisma/cli-engine` with the compatibility promise for `definePrismaConfig` and the config types.
- The control plane: its four imports change to `@prisma/orm-postgres/control`; a ticket or pull request in step with slice 2.
- Composer: its one import changes; a ticket or pull request in step with slice 2.
- Status: tickets filed: `@prisma/cli-engine` TML-3986, the control plane TML-3993, Composer TML-3992. Each must merge before its product upgrades to the release that carries slice 2.

### 5. Names inside the kept platform paths (scope to agree)

- For each GA platform package, decide for each exported name whether it stays, gets a level prefix or stops being exported. One pull request per package.
- Also to decide here: the protected members of `SqlRuntimeBase` the Supabase extension uses that are still GA (`acquireRawConnection`, `queryAgainstQueryable`, `executeStatisticsAgainstQueryable`, `runPreparedQueryAgainstQueryable`, `runPreparedExecuteAgainstQueryable`, `planContentHashFor`), and whether `BuiltinFunctions` and `FunctionsContext`, which the published `Functions` type names in its signature, are exported again. Slice 3 made the rest of that seam Early Access by name. And whether the wiring paths that a package-level path still re-exports, such as `contract/validate-once` and `migration-tools/package`, should leave it: slice 3 kept them because the last release re-exported them.
- Status: scope agreed; contract for the framework in [slices/5-framework-names.md](slices/5-framework-names.md). Framework: merged in prisma/orm#31361: `@prisma/orm-framework` stops publishing 134 names, and `audit-names/framework.md` records the decision for each name. SQL family: merged in prisma/orm#31426; contract in [slices/5-sql-family-names.md](slices/5-sql-family-names.md): `@prisma/orm-family-sql` stops publishing 234 of its 1,270 names, and `audit-names/family-sql.md` records the decision for each name; every extension upgrade guide now names only published paths. PostgreSQL target: merged in prisma/orm#31431; contract in [slices/5-postgres-target-names.md](slices/5-postgres-target-names.md). Toolchain: merged in prisma/orm#31435; contract in [slices/5-toolchain-names.md](slices/5-toolchain-names.md).
- The SQL family PR also fixes the published extension guides that still tell authors to import from an `@internal/*` package, such as the rc.11 to rc.12 step that imports from `@internal/sql-relational-core/ast`: an extension author cannot import those. Name the published path, or say what to do without the name.

### 6. Published packages name each other by their published names, and only a facade re-exports another package's names

This slice joins two rules about how one published package refers to another. Each module is published from exactly one package, so both depend on the paths slices 2 and 3 keep.

**Imports across a published package boundary use the published name.** This is GA plan stream 6 row 19. Today code imports workspace names such as `@internal/contract/types`. The shell build (`packages/0-config/tsdown/shell-build.ts`) maps them to published names in Rolldown's `resolveId`, and in `rewriteInternalModuleNames`, which rewrites the bundled `.d.mts` text with regular expressions. Naming workspace packages in declarations has already shipped a bug: the declaration bundler did not recognise star re-exports spelled with `@internal/…` names, so every `contract-types.d.mts` lost the `type` of an `export type *` (fixed in prisma/orm#31266 by restating each type-only star in the generated entry under its published name). Across a published package boundary, code imports the published name, such as `@prisma/orm-framework/contract/types`. Inside one published package, `@internal/…` imports stay. `pnpm lint:deps` fails on an `@internal` import that crosses the boundary, using the table the build already holds (`platformEntrypointOf`). After that, #31266's restated stars and the text rewrite can go. A spike on one family package comes first. It checks whether `@internal` references still survive in one package's own declarations, that no package imports its own published name, and how type-checking through built `dist` changes build order and editor feedback.

**Only a facade re-exports another package's names.** Once packages import each other by published name, a re-export of one would quietly promise it at a second path.

- Every re-export is another import path we must keep until Prisma 9, and it hides which package owns the name. So only a facade may re-export names from another package. There is one facade per database, and an application installs one. Every other package, platform package or extension, exports only its own code; it must not act as a barrel file or a proxy for another package.
- Extensions re-export one name today: the Supabase extension's `runtime` re-exports `IsolationLevel` from the PostgreSQL facade. An application that uses Supabase already depends on the facade and imports it from there.
- Today the GA packages publish 93 names from a package that does not own them, and a facade forwards some of those paths, so a name such as `assembleAuthoringContributions` (framework, then the SQL family's `family/control`, then each SQL facade) is promised at four paths.
- A re-export stays when files we generated earlier import the name from it, such as stored migration files importing `MigrationCLI` from `target/migration`. Each one is listed with its reason.
- One lint rule in `lint:deps` covers both: it fails on an `@internal` import that crosses a published package boundary, and on a re-export of another package's names from any package that is not a facade, extensions included, unless the line is listed with its reason.
- `unknownTypeChoiceArgumentMessage` was kept published by slice 5 on the belief that the PostgreSQL facade's build bundles a copy of psl-parser's `interpret` module. The spike showed it does not: the facade lists `@internal/psl-parser` only as a development dependency, only its tests import it, and its `dist` holds no psl-parser code. Only psl-parser uses the name, so it moves to an unpublished framework subpath, and the facade's dependencies need no change. This must land before 8.0; otherwise the name is promised until Prisma 9 with no user.
- To decide while building: the facades also re-export about 20 names into their own wiring paths, such as `runtime`, that a forwarded path like `family-runtime` already carries. Check what the `prisma orm init` template imports before removing them.
- Comes after slices 2 and 3, which remove many of these paths. Must land before 8.0.
- Follow-up before 8.0: the docs site (prisma/web) teaches `Scalars` and `Shape` from `@prisma/orm-<database>/family-contract/types` and, on MongoDB, `@prisma/orm-mongo/family-contract`. Change those pages to the facade's `components/runtime`, then drop the four `Scalars` and `Shape` entries from `packages/9-public/re-export-exceptions.json` and stop the SQL and MongoDB families re-exporting them.
- To decide before either goes GA: the MariaDB facade re-exports the MySQL facade's `contract-builder` names, a facade re-exporting another facade. The re-export rule allows it, since both are facades, but it promises each name on two facades.
- Follow-up: an application whose config names its own family, target, adapter and driver imports the generic `defineConfig` from `@prisma/orm-toolchain/cli/config-types`, an exception to ADR 329 kept in slice 6a. Give the facades' `config` paths a way to express such a config, so applications stop importing a platform package and the exception can end.
- Status: split by the spike ([spikes/published-name-imports.md](spikes/published-name-imports.md)). The re-export rule and `unknownTypeChoiceArgumentMessage` land before 8.0: merged in prisma/orm#31439; contract and what was decided while building in [slices/6-only-facades-re-export.md](slices/6-only-facades-re-export.md). Non-facade packages stop publishing 103 re-exports, 70 stay with their reasons in `packages/9-public/re-export-exceptions.json`, and `lint:deps` enforces the rule. Importing other packages by published name cannot land one package at a time and changes nothing users see; it waits until after 8.0, and may be replaced by a build check that no built shell's declarations name a workspace package. The spike also found that the restated type-only stars from prisma/orm#31266 stay, and that the PostgreSQL facade's psl-parser dependency needs no change.

## Other work nearby

- `api:compat` reports a break record whose test no longer breaks, but not one whose test it leaves undecided, such as a type it does not compare. Such a record stays without anything noticing: two on a path slice 3 removes, from prisma/orm#31150, were found only by review. A check that lists records no comparison decided would close the gap.
- 46 migration snapshot files stored in the examples (44 under `examples/prisma-8-demo/fixtures/`, one under `examples/prisma-8-demo/migrations/snapshots/`, one in `examples/prisma-8-postgis-demo`) import `@prisma/orm-postgres/adapter/operation-types`, which no release since rc.12 publishes, and nothing fails. Stored files must keep compiling, so either those snapshots are regenerated or a test type-checks every stored snapshot against the build. Found by slice 2's reviews; it predates this project.
- The documentation site (prisma/web) imports three facade paths that slice 2 removed. `@prisma/orm-postgres/relational-core/ast`, on `orm/middleware/authoring-custom-middleware.mdx` and `orm/middleware/how-middleware-works.mdx`, is forwarded again by slice 3, so those two pages need no change. `orm/reference/raw-queries.mdx` and `orm/reference/sql-query-builder.mdx` import `param` from `relational-core/expression`; they change to `@prisma/orm-postgres/runtime`. `orm/reference/error-reference.mdx` names `utils/structured-error` for `isStructuredError`; it changes to `@prisma/orm-postgres/runtime`. That page is generated from `docs/reference/error-reference.md` in this repository, which already says `runtime`, so it changes at the next sync. These pages change in the docs pull request of the first release that carries slice 2, or readers copy imports that fail. Found by slice 3's census.

- The capabilities session is renaming `capabilities` to `requiredCapabilities` in `contract.json`, and the own-tables session is renaming the marker to signatures across exported names. Each slice checks with them before it changes an export they change.
- Slices 2 and 3 both edit `shells.ts`, so they go one after the other.
- A PSL contract with a default control policy needs `prismaContract` from the SQL family and `postgresCreateNamespace` from the PostgreSQL target, so its config names two platform packages, which application code otherwise never does. An option on the facade's `defineConfig` for the policy would remove both; it belongs with the work on database change policies.
