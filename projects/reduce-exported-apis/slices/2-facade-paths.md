# Slice 2: the facades pass on only what an application uses

One pull request. The project's purpose and rules are in [../spec.md](../spec.md); the decision for each path is in [../audit.md](../audit.md).

## Why

Each facade passes the platform packages on under its own name, whole: every path of the contract package, the component package, the general helpers, the family's control package, the target. `@prisma/orm-postgres` has 167 paths this way, and each would be promised until Prisma 9. An application uses 32 of them.

## What changes

1. **`packages/0-shared/publish-surface/src/shells.ts`** lists, for each forwarded package, the subpaths a facade passes on, instead of forwarding the package whole. The list is the audit's "keep" rows for `@prisma/orm-postgres`:

   - Generated and stored files: `contract-types`, `migration`, `contract/types`, `family-contract/types`, `target/codec-types`, `target/operation-types`, `target/migration`, and for a contract space's migrations `family/control` and `target/planner-target-details`.
   - Application code: `adapter/column-types`, `builder/runtime`, `builder/types`, `components/runtime`, `family-runtime`, `orm-client`, `target/codec-ids`, `target/full-text`, `target/runtime`, `vite-plugin-contract-emit`, and `migration-tools/{aggregate,hash,io,spaces}`.
   - The facade's own code, which does not change: `config`, `contract-builder`, `control`, `family`, `init`, `runtime`, `serverless`, `static`, `target`.

   `utils` is not passed on at all. The other four facades follow the same list, plus the MongoDB facade's own query modules (`orm`, `query-builder`, `value`, `query-ast/execution`).

2. **The examples, docs and skills** change each import of a removed path:
   - Code that is an extension (the extension packages of `examples/multi-extension-monorepo`, the in-application extension `examples/prisma-8-demo/src/extensions/engagement-stats.ts`) imports the platform package, as an extension author does, and its example lists that package.
   - Application code that imports a general helper (`utils/casts`, `utils/structured-error`) stops: an application does not need Prisma for a cast.
   - Application code that turns out to need a removed path is a finding for the audit. Either the path is kept, with its reason, or the application changes.

3. **Records for the API check**: one `path` record per removed path in each facade's `api-breaks.json`, with a reason that says what the import changes to.

4. **Upgrade instructions** for applications and extension authors list each removed path and its replacement, with a script where the change is one import line for another.

## To settle while building

- `driver/runtime`: the control plane imports `suppressIdleConnectionErrors` from it. If an application needs that function to run on a serverless platform, the facade keeps a way to reach it (the framework also exports it); otherwise the control plane changes.
- `components/ir`, `components/control`, `contract/enum-accessor`, `relational-core/ast`, `relational-core/aggregate-descriptor-registry`: imported by the examples' tests and their in-application extension. Each is either an extension author's import (it moves to the platform package) or an application's (it is kept).

## Decided while building (2026-11-29)

- **`driver/runtime` goes.** An application does not need `suppressIdleConnectionErrors`: the driver and `postgres()` already apply it to every pool and client they are given. The control plane imports it from `@prisma/orm-framework/utils/suppress-idle-connection-errors` if it still needs it.
- **The five paths the examples' tests import all go.** `components/ir`, `components/control`, `relational-core/ast` and `relational-core/aggregate-descriptor-registry` are what an extension author imports, so the tests import the platform packages. `contract/enum-accessor` had one application use, the `EnumValues<…>` type, and `(typeof x.values)[number]` gives the same type. Slice 3 reversed this for `relational-core/ast`: the docs site's two middleware pages import `AndExpr` and `BinaryExpr` from `@prisma/orm-postgres/relational-core/ast`, because an application's middleware that rewrites a query builds AST nodes. The census did not read the docs site when this slice was built, so it saw no application use. The SQL facades forward the path again, its break records are gone, and this slice's upgrade scripts no longer rewrite it.
- **`relational-core/expression` goes, and each SQL facade's `runtime` exports `param`.** The raw SQL examples for MySQL and MariaDB need `param` to give a value its codec. The path would have forwarded 54 names to give them that one.
- **Each facade's `runtime` exports `isStructuredError`.** Applications are told to recognise a Prisma error with it, and with `utils` gone they had no facade path for it.
- **The audit was wrong in two places.** `adapter/codec-types` on SQLite, MySQL and MariaDB and the MongoDB `family-contract` root stay, because `contract.d.ts` files and migration snapshots written by earlier releases import them. No SQLite snapshot from those releases is committed, so the census could not see the SQLite case; a reviewer found it in the release tags. SQLite's `components/control`, `schema-ir/types` and `target/data-types` go: the census counted a test harness as a generated file because its path contains `/migrations/`. The census and the audit are corrected.
- **Projects left by 8.0.0-rc.25 run the upgrade script first.** The end-to-end test that checks those projects keep working copies each one, runs this step's upgrade script on the copy, then emits. Their config files import removed paths, because the PostgreSQL README taught them at rc.25. The emitted contract types and the contract sources are still type-checked unchanged.
- **The README's PSL config with a default control policy imports `postgresCreateNamespace` from `@prisma/orm-target-postgres`.** The same block already imported `prismaContract` from the SQL family. The real fix is a `defaultControlPolicy` option on `defineConfig`; see the plan.
- **A forward must list its subpaths.** `subpaths` is required on `ShellReexportMapping` in `shells.ts`, and `root` is gone: a forward publishes the package's root only when its list contains `'.'`. Leaving the list out used to forward the whole package, which is how the facades grew to 165 paths. A test pins each facade's published paths.
- **The application upgrade script sends three kinds of import to the facade, the rest to the platform package.** An import of only `param` or only `isStructuredError` goes to the facade's `runtime`. An import of only the default export of `target/pack` or `family/pack` goes to the facade's own `target` or `family`, which export that default and nothing else. Every other import goes to the platform package that owns the module.
- **The API check can record identical errors.** The last release's demo had eight errors with the same line, code and message, which the check could not record, so example-error records take an optional `count`.

## Outside this repository

- The control plane's four imports (`adapter/control`, `driver/control`, `target/control`, `driver/runtime`) change to `@prisma/orm-postgres/control`'s `createPostgresControlClient`, or to the platform packages. A pull request in prisma/pdp-control-plane, merged before this slice is released.
- Composer's import of `family-contract/canonicalization-hooks` changes to `@prisma/orm-family-sql/contract/normal-form`, which Composer's extension pack is allowed to use as an extension author. The SQL family renamed the module in this release (prisma/orm#31203), and `normalizeSqlStorage` replaces `sqlContractCanonicalizationHooks`. A pull request in prisma/composer, merged before this slice is released.
- Tickets: Composer is TML-3992, the control plane TML-3993.

## Done when

- `@prisma/orm-postgres` exports exactly the paths listed above, and the other facades exactly their lists.
- Every example builds and passes in CI.
- The API check passes, with each removed path recorded.
- A drive code review of the final commit is clean.
