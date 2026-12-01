# Deferred: found during this project, belongs to other work

## The `prisma` CLI can write an older file format than the project's packages, with no warning

Found 2026-11-29 while building the new repository. `prisma@8.0.0-rc.36` depends on its own exact `@prisma/orm-toolchain` and `@prisma/orm-framework` and runs its commands from that copy. In a project whose ORM packages are a different release candidate or development build, `prisma contract emit` and the migration commands write files in the toolchain copy's format: it wrote `"schemaVersion": "1"` where the project's packages expect `"formatVersion": 1`. All of these are release 8.0, so a check that compares only the major and minor (the check ADR 329 records for the tool) would not catch it.

ADR 329 already records that the tool carries its own copy, and the tool's check that it is on the same minor as the application's packages is decided there but not built yet. This belongs there: the tool's check has to cover a stored-format difference within one minor, not only a different minor. Until then, the new repository overrides the CLI's two dependencies (see slice 2 and 3 in [plan.md](plan.md)).

## The deep entrypoints an outside extension relies on

The export-reduction work (reducing what the packages export, and renaming paths that contain "internal", before GA) should know what the ParadeDB package imports, because it is the first extension outside this repository. The list is in the new repository's `DEVELOPING.md` after slice 2; it includes `@prisma/orm-framework/utils/invariant-error`, `@prisma/orm-framework/utils/structured-error`, `@prisma/orm-family-sql/family/control`, `@prisma/orm-family-sql/relational-core/ast`, `@prisma/orm-family-sql/relational-core/expression` and `@prisma/orm-toolchain/migration-tools/spaces`. Done 2026-11-30: the list is on TML-3979. prisma/orm#31276 had by then removed two of the paths the package's tests used (`migration-tools/constants` and `migration-tools/migration-graph`) and renamed `utils/internal-error`; the new repository followed in prisma/orm-extension-paradedb#6, and the list on the ticket is the one after that change.

## Schemas an extension or target hands over that our packages build into their own arktype schema

Found 2026-11-29 in the review of the arktype fix (branch `bot/arktype-second-copy`). Three places still need one copy of arktype:

- The SQL family's `validators.ts` checks an entity-kind entry schema's result with `instanceof`. No production code passes an extension's entity kinds today, but `PostgresContractSerializer`'s public constructor accepts them.
- Mongo builds contributed fragments into this copy's `type({...})`.
- The SQL migration operation reader builds the target's operation-details schema into the family's own arktype schema.

Standard Schema cannot read a schema that has been composed into another, so the last two need a different fix. No extension outside this repository reaches any of them today. It matters once one contributes entity kinds or fragments; record it beside ADR 225 when that work starts.

## arktype-json should take arktype as a peer dependency

Found in the same review. arktype-json only works when the application itself uses arktype, which is the case ADR 329 and ADR 219 make a peer dependency for (the database driver). Its contract-loaded path also rebuilds a column's schema from the stored `schema.json`, arktype's internal form, with arktype-json's own copy. A separate pull request in this repository. Filed as TML-4015.

## A `contract.prisma` cannot use an extension's index type through the facade's config

Found 2026-11-29 while building the new repository's tests. Through `defineConfig` from `@prisma/orm-postgres/config`, a PSL contract's `@@index(type: "bm25")` fails with "unregistered index type". The extension's control descriptor does carry its index types. The cause is that the CLI hands a PSL source only the extensions' ids (`load-contract-source.ts`, and the language server does the same), the interpreter builds stub pack references from them, and the facade's `defineConfig` passes no `composedExtensionPackRefs`. The MySQL and SQLite facades have the same omission. The fix belongs in each SQL facade's `defineConfig`, with no framework change; it restores a form ADR 210 documents as supported. The docs say a BM25 index needs a TypeScript contract. But `prisma contract print` writes exactly that PSL for a TypeScript contract with a BM25 index, so emitting the printed PSL does not give the same contract, which breaks what `contract print` promises. This repository's round-trip test passes pack references directly, so it does not see it. The workaround in the new repository is `prismaContract(…, { composedExtensionPackRefs })` from `@prisma/orm-family-sql/contract-psl/provider`. Fixed in prisma/orm#31258 (merged 2026-11-30): the SQL `defineConfig` now passes the config's extensions to the PSL reader. The new repository dropped the workaround in prisma/orm-extension-paradedb#5.

## Declaration emit fails for a `defineContract` contract when pnpm installs the ORM from the registry

Found the same day. With `declaration: true`, any exported `defineContract` contract gets TS2742 ("the inferred type … cannot be named without a reference to `.pnpm/…`; this is likely not portable") when pnpm installed the ORM packages from the registry, even with no extension. The modules involved include `@prisma/orm-framework/contract/types`, `@prisma/orm-target-postgres/target/codec-types` and `temporal-spec`. The repository's declaration-emit test used workspace links, so it did not see it.

Fixed in prisma/orm#31260 and #31266 (both merged 2026-11-30), the pull requests that added `packages/9-public/@prisma/orm-framework/test/declaration-emit.test.ts`, which installs the packed packages with pnpm into an application shaped as ADR 329 describes. Each SQL facade's `contract-builder` entry now re-exports the types an inferred contract names, and a Mongo contract names its packs by interfaces that the family and target pack modules export. They missed one case: a contract that uses an extension's index type names `IndexTypeBuilder` or `IndexTypeRegistration`, which no `contract-builder` entry exported, and the test used no extension that registers an index type. Fixed in prisma/orm#31283 (merged 2026-11-30, in `8.0.1-dev.18`). The new repository's application check requires that declaration emit passes since prisma/orm-extension-paradedb#6.

## The contract-space layout rule has no PSL example in this repository

Found in the same review. The rule's preferred case, a PSL contract in `src/contract.prisma`, had ParadeDB as its only example. Supabase, the one remaining PSL contract space, keeps its contract in `src/contract/`, which the rule forbids. Settle Supabase's layout, or the rule, in their own change.

## The ORM's publish job can be run from any branch

Found 2026-11-29 in the review of the new repository's publish workflow, which had the same exposure and was fixed there. The ORM's `.github/workflows/publish.yml` gives `id-token: write` to a job that a hand dispatch can run from any branch, and it builds that branch's code; the check that a real publish runs only from `main` lives in files the branch controls, and the npm trusted publisher names no GitHub environment. The fix: a publish job in a GitHub environment that only `main` may deploy to, named in each package's npm trusted publisher, publishing tarballs packed in an earlier job without the identity. Filed as TML-4014.

## The framework's data types are tied to arktype

Found 2026-11-29; understood fully 2026-11-30. prisma/orm#31261 (merged) moved index options and JSON column schemas to Standard Schema, so an extension's own copy of arktype is checked correctly. The framework's data types were left: `DataType.params` in `packages/1-framework/1-core/framework-components/src/shared/data-type.ts` is typed as arktype's `Type`, and the framework uses arktype in two ways. `dataTypeParamsProblem` checks parameters with `instanceof arktype.errors`, so a schema from another copy lets refused parameters through (`renderSqlTypeName(bit, { length: 0 })` writes `bit(0)` into a migration; an `it.fails` test pins this). And `objectSchemaKeys` / `requiredSchemaKeys` read arktype's JSON form to learn a type's parameter names and which are required (`control-stack.ts` around line 417, `data-type.ts` around lines 248 and 328).

Fixed by the pull request on branch bot/datatype-params-standard-schema. `params` is now any Standard Schema, checked only through `['~standard'].validate()`; each data type declares its parameter names, each required or optional, beside the schema as `paramKeys`; the framework's data-type code imports nothing from arktype; and ADR 254 is amended (2026-12-01). The `it.fails` test is now an ordinary passing test.

## Two framework call sites still ask a Standard Schema their own way

Found 2026-12-01 in the review of the fix above. That fix moved the SQL family's helper for asking a pack's validator into the framework as `contributedSchemaIssues`, which runs `~standard.validate` and refuses an asynchronous answer with `CONTRACT.PACK_CONTRIBUTION_INVALID`. Two framework sites still call `~standard.validate` with their own handling: `validateCodecTypeParams` in `packages/1-framework/1-core/framework-components/src/shared/resolve-codec.ts`, which checks a column's type parameters against a codec's `paramsSchema` and refuses an asynchronous schema with `RUNTIME.TYPE_PARAMS_INVALID` as ADR 208 says, and `authoringTypeParamsIssue` in `packages/1-framework/1-core/framework-components/src/shared/framework-authoring.ts`, which checks the type parameters a TypeScript type constructor produced against the codec's `paramsSchema` and refuses an asynchronous schema with an `InvariantError`. Both test for a promise with `instanceof Promise`, which misses a promise from another realm. They were left because each refuses an asynchronous schema with its own error, so folding them into one helper means deciding which error an asynchronous codec schema should raise, and that is outside a change about data types. Until then the framework has three ways to ask a Standard Schema, and a fix to one (for example how a promise from another realm is recognised) has to be made in each.
