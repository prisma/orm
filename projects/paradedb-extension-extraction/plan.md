# Plan: the ParadeDB extension moves to its own repository

**Spec:** [spec.md](spec.md). **Design notes:** [design-notes.md](design-notes.md).

Five slices. Slices 1 to 3 build the new repository. Slice 4 lands here and can run beside them. Slice 5 lands here last, after the new repository has published.

```text
1 repository with history ──► 2 tests and CI ──► 3 release machinery ──┐
4 test-only index-type pack (here, in parallel) ───────────────────────┴──► 5 removal here + first publish there
```

## Things only Will can do

These are listed once here and asked for at the slice that needs them.

- Slice 1: create `prisma/orm-extension-paradedb` (public) if the bot cannot, and give the bot push access and `@prisma/ORM-TS-Maintain` admin.
- Slice 2: turn on branch protection for `main` with the required checks, the DCO app, auto-merge and squash merges.
- Slice 3: on npm, add a trusted publisher for `@prisma/orm-extension-paradedb`: repository `prisma/orm-extension-paradedb`, workflow `publish.yml`. Keep the old publisher (this repository) until slice 5 merges, then remove it.
- Slice 5: approve the first real publish.

## Slice 1: the repository, with history, building on its own

**After this slice:** `prisma/orm-extension-paradedb` exists, holds the three folders with their git history, and `pnpm build`, `pnpm typecheck` and `pnpm lint` pass in it against the published `@prisma/orm-*` packages. No CI yet.

- **History.** Export the history of `packages/3-extensions/paradedb`, `packages/9-public/@prisma/orm-extension-paradedb` and `examples/paradedb-demo` with `git format-patch --root --binary` limited to those paths, and replay it with `git am` into a new repository under `wip/orm-extension-paradedb/`. The paths have not moved, so no renames need following. This needs nothing installed (`git filter-repo` is not, and would be a download). The move to the new layout is a normal commit after the replay.
- **Layout.** A pnpm workspace with two members: `packages/orm-extension-paradedb` (the merged package) and `examples/paradedb-demo`.
- **One package.** Merge the internal source package and the shell into one hand-written package: `src/`, `migrations/`, `prisma.config.ts`, the contract files, `tsdown.config.ts` with explicit entries for `control`, `index-types`, `operation-types`, `pack`, `runtime`. Rewrite each `@internal/*` import to its published entrypoint. The current build's output already shows the mapping:
  - `@internal/sql-contract/*` → `@prisma/orm-family-sql/contract/*`
  - `@internal/family-sql/control` → `@prisma/orm-family-sql/family/control`
  - `@internal/sql-relational-core/*` → `@prisma/orm-family-sql/relational-core/*`
  - `@internal/sql-runtime` → `@prisma/orm-family-sql/runtime`
  - `@internal/utils/*` → `@prisma/orm-framework/utils/*`
  - `@internal/migration-tools/spaces` → `@prisma/orm-toolchain/migration-tools/spaces`
  - `@internal/contract/types`, `@internal/target-postgres/codec-types`, `@internal/target-postgres/operation-types` (type-only): find the published entrypoint for each; if a type is not published, carry a local substitute and record the gap in `DEVELOPING.md`.
- **Manifest.** `@prisma/orm-*` packages as peer dependencies at one exact `8.0.0-rc.N` (the current one) and again as development dependencies. Version `0.18.0`. `repository` pointing at the new repository with its `directory`. `license: Apache-2.0`. The optional TypeScript peer. The `prisma-orm-extension` keyword (ADR 308 says this package lacks it as "a proof of concept"; ADR 330 retired that label, so it gets the keyword like every other extension).
- **Root files copied from this repository and cut down:** `.tool-versions` (Node 24.22.0, mise), `packageManager` pinned pnpm, `pnpm-workspace.yaml` with a catalog, `tsconfig.base.json`, `biome.jsonc` (with the plugins that apply: no bare casts), `vitest.config.ts`, `.gitignore`, `.gitattributes`, `.husky/` with the commit sign-off check and lint-staged, `LICENSE`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CONTRIBUTING.md` (DCO, how to run tests, how to upgrade to a new ORM release), `README.md` (the user guide, from today's package README and the hidden docs-site page), `DEVELOPING.md` (layout, the published-entrypoint rule, recorded gaps), `CHANGELOG.md`.
- **Agent guidance:** `AGENTS.md` and `CLAUDE.md` for this repository, and the rules from `.agents/rules/` that apply to one package (tests, casts, arktype, imports, comments, sign-off). No copies of rules that are about this repository's layering.
- **Check:** clean clone, `pnpm install --frozen-lockfile`, build, typecheck, lint. `git log --follow` on a source file shows its history from this repository.

**As built (2026-11-29):** 159 replayed commits, trees identical to this repository's. Decisions made while building:

- The ORM packages are pinned to the development build `8.0.0-rc.25-dev.25`, because `main` (which the source matches) is ahead of `rc.25`. It moves to each release candidate through the upgrade flow once one contains what the source needs (slice 3), and publishes nothing before release 8.0 (see the spec on versions).
- The published `prisma` CLI depends on its own exact `@prisma/orm-toolchain` and `@prisma/orm-framework`, and with a different ORM version it silently writes the old file format. ADR 329 already records that the tool carries its own copy, and the maturity project proposes the tool's version rules as their own project. Until a `prisma` release matches, `pnpm-workspace.yaml` overrides those two dependencies to the peer version.
- The contract's types module is the published `@prisma/orm-postgres/contract-types`; the `#contract-types` shim is gone.
- Before the first push, every `#N` in the replayed messages names its repository, so it does not link to the new repository's own numbers. Numbers up to 1053 are `prisma/prisma-next` pull requests (where Prisma 8 started), numbers from 29812 are `prisma/orm`, and a number that a message ties to another repository keeps it. Only link text inside Dependabot's release notes is left bare.

## Slice 2: tests and CI

**After this slice:** every pull request in the new repository runs the full set of checks, including tests against a real ParadeDB database.

- **Unit tests.** The four test files move with the package. The ones that import internal modules (`migration-tools/constants`, `/hash`, `/migration-graph`, `sql-contract/canonicalization-hooks`, `sql-operations`) are rewritten against published entrypoints, or the assertion is rewritten to go through what a user can call.
- **Tests that move here from this repository**, because they test ParadeDB rather than the framework. Each is copied here in this slice and deleted there in slice 5: `paradedb-bm25-narrowing.test.ts`; the ParadeDB case of `fns-parity.test-d.ts`; the declaration-emit case (`sources/paradedb.ts`, and ParadeDB in `sources/mixed.ts`); the PSL print round trip of the package's and the demo's contracts; the Prisma 7 check that the `pg_search` binding names this package's real `/control` export and space id; the check of the contract's types module (now: `contract.d.ts` typechecks against `@prisma/orm-postgres/contract-types` without `skipLibCheck`); and the `db sign` / `db migrate` journey for `pg_search`, here against the real ParadeDB image rather than PGlite.
- **The space id `paradedb` is a promise to the ORM** (its Prisma 7 binding uses it, and it names applications' `migrations/paradedb/` folder). A test pins it.
- **Checks that keep "only what npm has" true:** a lint that refuses `@internal/*` and `@repo/*` imports anywhere; a manifest check that every `@prisma/orm-*` peer is exact (until 8.0) and matches its development dependency; a check that each `overrides` entry for the `prisma` CLI equals the peer version, and fails once it is redundant.
- **Deep entrypoints.** `DEVELOPING.md` lists every `@prisma/orm-*` subpath the package imports, so the export-reduction work in this repository can see what an outside extension relies on (several, such as `@prisma/orm-framework/utils/internal-error`, may be renamed before GA). The list goes to that work at the same time (see [deferred.md](deferred.md)).
- **Coverage:** Vitest coverage with a threshold in the package's own `vitest.config.ts` (the copied `coverage.config.json` was deleted in slice 1).
- **Database tests.** The demo's `bm25.integration.test.ts` and a new package-level test that applies the extension's migrations to an empty database, run against a `paradedb/paradedb` image pinned by digest, as a service container. With no database they fail with a message that says `docker compose up`; they never skip.
- **Contract and migration check.** Re-emit the contract space and the demo's contract, regenerate migrations, and fail on any diff (this repository's `fixtures:check` for one package).
- **CI workflow (`ci.yml`)**, jobs modelled on this repository's: build, typecheck, lint, unit tests with coverage and a threshold, database tests, the contract check, clean-tree check, manifest check, a packed-tarball check (no `workspace:` or `catalog:` left, every imported package declared), Markdown link check, workflow-trigger check (no `pull_request_target`). A shared `.github/actions/setup` like this repository's.
- **Security:** `pr-code-security.yml` using the org's shared secret-detection workflow and semgrep, `codeql-analysis.yml`, Dependabot for npm and actions with the same cooldowns, every action pinned to a commit hash.
- **Templates and owners:** `CODEOWNERS` (`@prisma/ORM-TS-Maintain`), the pull request template (without the skill-update section, plus "Upgrade notes"), issue templates.
- **Check:** a pull request with a planted failure in each kind of check goes red on that check, and green when reverted. Run the database tests against the real image locally once.

## Slice 3: release machinery and the run against the ORM's `dev` packages

**After this slice:** the new repository can publish, proven by a dry run, and a scheduled run tells it when the ORM's `main` breaks it.

- **`publish.yml`.** Runs on a push to `main` that changes the package's `version`, and by hand with `dry-run` on by default. npm trusted publishing (`id-token: write`, no token), `--provenance`, tag `latest`, a git tag `v<version>` and a GitHub release with the changelog section. Refuses to publish when the version is already on npm, when the changelog has no section for it, or when the tarball check fails.
- **Versioning.** The package's own `version` in `package.json`, raised by hand in the pull request that should release. The convention in ADR 330 for packages outside this repository is a recommendation; this package keeps the `0.x` line that ADR 330 and the release procedure already announce.
- **Publish guards:** refuse a manifest whose `@prisma/orm-*` entries name a `-dev.` version, and refuse while any `overrides` entry for the `prisma` CLI is present.
- **The CLI's version for an extension author.** `skills/prisma-8/references/upgrade-extension.md` (in this repository) has no step for choosing the `prisma` CLI's version. Add one, from what this repository learns.
- **`compat-dev.yml`.** Nightly, and by hand: install the newest `@prisma/orm-*` under the `dev` tag over the declared versions, build, typecheck, run all tests. On failure, open or update one issue in the new repository.
- **Upgrade path.** Write in `CONTRIBUTING.md` that moving to a new ORM release follows the `prisma-8` skill's extension-upgrade flow. Try it once from the current release candidate to the next, if one is out during this slice, and fix what the flow gets wrong in this repository's skill.
- **Onto release candidates through the upgrade flow.** When the next release candidate is out (the first one that contains what the source needs), move from the development build to it with the `prisma-8` skill's extension-upgrade flow, and keep following release candidates that way, so release day is not the flow's first use. The development-build run stays as the early warning. If the flow cannot start from a development build, fix the flow in this repository's skill.
- **The release-day pull request.** Prepare the pull request that moves to `^8.0.1` and sets `0.18.0` before release 8.0, so that publishing it is one step of the release procedure.
- **Check:** a dry run of `publish.yml` on a branch passes and publishes nothing. `compat-dev.yml` passes against today's `dev` build.

## Slice 4 (this repository, in parallel): keep the framework's coverage without ParadeDB

**After this slice:** every framework property that only ParadeDB exercised here is also exercised by a test-only pack. ParadeDB's own checks stay until slice 5, because this repository still publishes the package until then.

- **A test-only pack**, `test/integration/test/pack-fixture/` with a short README (like `contract-space-fixture/`), private and not published. It registers one index type with options (the index-type registry, ADR 210, and the PSL `@@index(type: …)` path) and one query operation whose result keeps its methods (the property `fns-parity.test-d.ts` checks only through ParadeDB's `paradeDbProximity`). No contract space: pgvector and PostGIS cover that.
- **New tests on the pack:** TypeScript narrowing of a pack's index types (a copy of `paradedb-bm25-narrowing.test.ts`); the PSL print round trip of an extension index type with options; `psl-index-type-options.integration.test.ts` moved onto the pack; the "keep the methods of a result" case of `fns-parity.test-d.ts` on the pack.
- **ParadeDB's rows stay** in the round-trip, `db sign` / `db migrate`, Prisma 7 extension-pack, declaration-emit, expression-registration, rendered-output, alter-type and types-module tests until slice 5.
- **Tests that name ParadeDB only as sample data** (`canonicalization.test.ts`, the telemetry tests): another extension's name.
- **Moved out of this project:** the SQL family's checks of index options and data-type parameters test `result instanceof type.errors`, so a validator from a pack on a second copy of arktype lets invalid values through. The review found the same defect in the arktype-json extension and in the framework's `dataTypeParamsProblem`. It is a bug fix of its own, on branch `bot/arktype-second-copy` with its own pull request; the framework part waits on Will's decision.
- **Check:** each repointed test fails when the framework code it covers is broken (plant the defect in the index-type registry, not in a widely used package), and passes again when reverted. Run only the touched test files locally; CI runs the rest.

## Slice 5 (this repository): remove ParadeDB, then publish from the new repository

**After this slice:** this repository has no ParadeDB package, and `@prisma/orm-extension-paradedb@0.18.0` is on npm from the new repository.

- **When:** after the last release candidate is cut and before release 8.0. Until then this repository publishes the package with each release candidate.
- **Delete** `packages/3-extensions/paradedb`, `packages/9-public/@prisma/orm-extension-paradedb`, `examples/paradedb-demo`, and their entries in `architecture.config.json`, `shells.ts`, `levels.ts` (and its tests), the release-plan fixtures and tests, `all-shells-tarball.test.ts`, `list-error-codes.mjs`, `test/e2e/framework/package.json`, `test/integration/package.json`, and the lockfile (through `pnpm install`).
- **Delete ParadeDB's tests here**, which the new repository runs by now (slice 2): `paradedb-bm25-narrowing.test.ts`; the ParadeDB rows of `fns-parity.test-d.ts`; `declaration-emit/sources/paradedb.ts`, its entry in the expected list and ParadeDB in `sources/mixed.ts`; the ParadeDB contracts in the every-contract round trip; the ParadeDB rows of the `db sign` / `db migrate` journey, the Prisma 7 extension-pack test, the expression-registration, rendered-output and alter-type tests; ParadeDB's line in the emitter's types-module list. The Prisma 7 test keeps one check that the `pg_search` binding names `@prisma/orm-extension-paradedb/control`.
- **Fix `contract-space-package-layout.mdc`** rather than repoint it: it cites ParadeDB as the example of an `emptyContract` space, which it is not (its contract is PSL, and no extension uses `emptyContract`). Read the rule whole and rewrite the examples from what the remaining extensions do, including Supabase's `src/contract/` folder.
- **Versions in the docs:** ADR 330, `releasing.md`, `versioning.md` and the `prisma-8` skill say the package is `0.18.0` from release 8.0, published from its own repository.
- **Documentation, updated in place** to say the package is published from its own repository: ADRs 210, 212, 239, 242, 270, 308, 312, 313, 321 and 330 (read each whole first, following `adr-writing.mdc`), the Ecosystem subsystem doc, the migration domain README, the glossary, `versioning.md`, `releasing.md` (step 3 takes its "removed" branch), the package naming conventions, `capabilities.md`, the error reference (ParadeDB's codes move to the new repository's docs; this page points there), the root `README.md`, and the Postgres target's comments that name it.
- **The `prisma-8` skill:** the upgrade flows say the package is published from its own repository with its own versions; the contract reference's ParadeDB usage moves to the package README. Old per-release upgrade guides under `upgrading/` and `upgrade-instructions/releases/` stay as they are.
- **Release notes:** a pending entry for the next release saying the package is now maintained at `prisma/orm-extension-paradedb`, its users write `^0.18.0`, and nothing else changes for them.
- **Order, written into `releasing.md` as steps of the release-8.0 procedure:** merge this pull request just before cutting release 8.0; cut it without the package; publish the new repository's prepared release-day pull request (`0.18.0` on `^8.0.1`) and confirm it and its provenance on npm; then publish the release notes, which say where the package is now; then Will removes this repository as a trusted publisher. Fallback if the new repository is not ready that day: this pull request waits, and this repository publishes `0.18.0` itself, as `levels.ts` provides.
- **Before deleting,** check `git log 5a526ee8a9.. -- packages/3-extensions/paradedb packages/9-public/@prisma/orm-extension-paradedb examples/paradedb-demo` and port anything there to the new repository.
- **Check:** a fresh app outside both repositories installs `@prisma/orm-postgres` and `@prisma/orm-extension-paradedb@0.18.0`, emits a contract with a BM25 index, applies the migrations to the pinned ParadeDB image and runs a ranked search. `git grep -i paradedb` here shows only the places listed above as intended (the Prisma 7 mapping, old release notes and upgrade guides, the changelog, and the docs that point to the new repository).

## Close-out

- [ ] Verify each "Done when" item in [spec.md](spec.md) from fresh evidence.
- [ ] Move anything long-lived from this folder to `docs/` (the gaps found in the published packages go to the export-reduction work's list, or to tickets).
- [ ] Strip links to `projects/paradedb-extension-extraction/`.
- [ ] Delete this folder.
