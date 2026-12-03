# Plan: the ParadeDB extension moves to its own repository

**Spec:** [spec.md](spec.md). **Design notes:** [design-notes.md](design-notes.md).

Five slices. Slices 1 to 3 build the new repository. Slice 4 and slice 5 land here, and slice 5, the removal, went first (see the spec, "The removal comes first").

**Status (2026-12-03):** the first release, `8.0.0-rc.28`, is prisma/orm-extension-paradedb#11; see `handover.md`. **Earlier status (2026-12-01):** slices 1, 4 and 5 done (prisma/orm#31254 merged); slices 2 and 3 are on the new repository's `main` with CI green; prisma/orm#31261, #31258, #31260 and #31266 merged; prisma/orm#31262 (the upgrade skill) merged. prisma/orm#31283 exports the types an extension's type names, so a contract using an extension index type passes declaration emit under pnpm. The new repository's settings, team access, DCO check and npm trusted publisher are set up; nothing there waits on Will until the first release. prisma/orm-extension-paradedb#5 and #6 (both merged) moved it to the ORM development build `8.0.1-dev.18`, where its nightly job against the ORM's newest `dev` packages passes. The first publish waits for an ORM release candidate that contains what the source needs, with a matching `prisma` CLI release, not for release 8.0. See `handover.md`.

```text
4 test-only pack (here) ──► 5 removal here (done first)
1 repository with history ──► 2 tests and CI ──► 3 release machinery and first publish (new repository)
```

## Things only Will can do

These are listed once here and asked for at the slice that needs them. All but the first real publish were done by 2026-11-30.

- Slice 1: create `prisma/orm-extension-paradedb` (public) if the bot cannot, and give the bot push access and `@prisma/ORM-TS-Maintain` admin.
- Slice 2: turn on branch protection for `main` with the required checks, the DCO app, auto-merge and squash merges.
- Slice 3: on npm, add a trusted publisher for `@prisma/orm-extension-paradedb`: repository `prisma/orm-extension-paradedb`, workflow `publish.yml`. Keep the old publisher (this repository) until slice 5 merges, then remove it.
- When the first release's pull request is open: approve it; its merge publishes. Now: the new repository's one-time setup in its `DEVELOPING.md` (the `npm-publish` environment, npm trusted publisher, removing the `prisma/orm` trusted publisher, two-factor publishing with tokens disallowed).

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
- **Manifest.** `@prisma/orm-*` packages as peer dependencies at one exact `8.0.0-rc.N` (the current one) and again as development dependencies. Version: the ORM release candidate it is built for until release 8.0, then `8.0.1-ea.0` (see the spec; it was `0.18.0` at first). `repository` pointing at the new repository with its `directory`. `license: Apache-2.0`. The optional TypeScript peer. The `prisma-orm-extension` keyword (ADR 308 says this package lacks it as "a proof of concept"; ADR 330 retired that label, so it gets the keyword like every other extension).
- **Root files copied from this repository and cut down:** `.tool-versions` (Node 24.22.0, mise), `packageManager` pinned pnpm, `pnpm-workspace.yaml` with a catalog, `tsconfig.base.json`, `biome.jsonc` (with the plugins that apply: no bare casts), `vitest.config.ts`, `.gitignore`, `.gitattributes`, `.husky/` with the commit sign-off check and lint-staged, `LICENSE`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CONTRIBUTING.md` (DCO, how to run tests, how to upgrade to a new ORM release), `README.md` (the user guide, from today's package README and the hidden docs-site page), `DEVELOPING.md` (layout, the published-entrypoint rule, recorded gaps), `CHANGELOG.md`.
- **Agent guidance:** `AGENTS.md` and `CLAUDE.md` for this repository, and the rules from `.agents/rules/` that apply to one package (tests, casts, arktype, imports, comments, sign-off). No copies of rules that are about this repository's layering.
- **Check:** clean clone, `pnpm install --frozen-lockfile`, build, typecheck, lint. `git log --follow` on a source file shows its history from this repository.

**As built (2026-11-29):** 159 replayed commits, trees identical to this repository's. Decisions made while building:

- The ORM packages are pinned to the development build `8.0.0-rc.25-dev.25`, because `main` (which the source matches) is ahead of `rc.25`. It moves to each release candidate through the upgrade flow once one contains what the source needs (slice 3), and publishes its first version on the first such release candidate that has a matching `prisma` CLI release (see the spec on versions).
- The published `prisma` CLI depends on its own exact `@prisma/orm-toolchain` and `@prisma/orm-framework`, and with a different ORM version it silently writes the old file format. ADR 329 already records that the tool carries its own copy, and decides the tool's check that it is on the same minor as the application's packages; that check is not built yet (see [deferred.md](deferred.md)). Until a `prisma` release matches, `pnpm-workspace.yaml` overrides those two dependencies to the peer version.
- The contract's types module is the published `@prisma/orm-postgres/contract-types`; the `#contract-types` shim is gone.
- Before the first push, every `#N` in the replayed messages names its repository, so it does not link to the new repository's own numbers. Numbers up to 1053 are `prisma/prisma-next` pull requests (where Prisma 8 started), numbers from 29812 are `prisma/orm`, and a number that a message ties to another repository keeps it. Only link text inside Dependabot's release notes is left bare.

## Slice 2: tests and CI

**After this slice:** every pull request in the new repository runs the full set of checks, including tests against a real ParadeDB database.

- **Unit tests.** The four test files move with the package. The ones that import internal modules (`migration-tools/constants`, `/hash`, `/migration-graph`, `sql-contract/canonicalization-hooks`, `sql-operations`) are rewritten against published entrypoints, or the assertion is rewritten to go through what a user can call.
- **Tests that move here from this repository**, because they test ParadeDB rather than the framework. Each is copied here in this slice and deleted there in slice 5: `paradedb-bm25-narrowing.test.ts`; the ParadeDB case of `fns-parity.test-d.ts`; the declaration-emit case (`sources/paradedb.ts`, and ParadeDB in `sources/mixed.ts`); the PSL print round trip of the package's and the demo's contracts; the check of the contract's types module (now: `contract.d.ts` typechecks against `@prisma/orm-postgres/contract-types` without `skipLibCheck`); and the `db sign` / `db migrate` journey for `pg_search`, here against the real ParadeDB image rather than PGlite.
- **The space id `paradedb` is a promise to applications:** it names their `migrations/paradedb/` folder. A test pins it. (The ORM's Prisma 7 binding no longer refers to it, since prisma/orm#31251.)
- **Checks that keep "only what npm has" true:** a lint that refuses `@internal/*` and `@repo/*` imports anywhere; a manifest check that every `@prisma/orm-*` peer is exact (until 8.0) and matches its development dependency; a check that each `overrides` entry for the `prisma` CLI equals the peer version, and fails once it is redundant.
- **Deep entrypoints.** `DEVELOPING.md` lists every `@prisma/orm-*` subpath the package imports, so the export-reduction work in this repository can see what an outside extension relies on (prisma/orm#31276 has since renamed `@prisma/orm-framework/utils/internal-error` to `utils/invariant-error` and removed two paths the tests used). The list goes to that work at the same time (see [deferred.md](deferred.md)).
- **Coverage:** Vitest coverage with a threshold in the package's own `vitest.config.ts` (the copied `coverage.config.json` was deleted in slice 1).
- **Database tests.** The demo's `bm25.integration.test.ts` and a new package-level test that applies the extension's migrations to an empty database, run against a `paradedb/paradedb` image pinned by digest, as a service container. With no database they fail with a message that says `docker compose up`; they never skip.
- **Contract and migration check.** Re-emit the contract space and the demo's contract, regenerate migrations, and fail on any diff (this repository's `fixtures:check` for one package).
- **CI workflow (`ci.yml`)**, jobs modelled on this repository's: build, typecheck, lint, unit tests with coverage and a threshold, database tests, the contract check, clean-tree check, manifest check, a packed-tarball check (no `workspace:` or `catalog:` left, every imported package declared), Markdown link check, workflow-trigger check (no `pull_request_target`). A shared `.github/actions/setup` like this repository's.
- **Security:** `pr-code-security.yml` using the org's shared secret-detection workflow and semgrep, `codeql-analysis.yml`, Dependabot for npm and actions with the same cooldowns, every action pinned to a commit hash.
- **Templates and owners:** `CODEOWNERS` (`@prisma/ORM-TS-Maintain`), the pull request template (without the skill-update section, plus "Upgrade notes"), issue templates.
- **Check:** a pull request with a planted failure in each kind of check goes red on that check, and green when reverted. Run the database tests against the real image locally once.

## Slice 3: release machinery and the run against the ORM's `dev` packages

**After this slice:** the new repository can publish, proven by a dry run, and a scheduled run tells it when the ORM's `main` breaks it.

- **`publish.yml`.** Runs on a push to `main` that changes the package's `version`, and by hand with `dry-run` on by default. Since prisma/orm-extension-paradedb#7 it also runs as a dry run on a pull request that raises the version, and `main` holds `0.0.0-unreleased`, which is never released, until the first release's pull request raises it, so no release needs a run started by hand. npm trusted publishing (`id-token: write`, no token), `--provenance`, tag `latest`, a git tag `v<version>` and a GitHub release with the changelog section. Refuses to publish when the version is already on npm, when it does not sort above every version on npm apart from the old development builds (prisma/orm-extension-paradedb#8), when the changelog has no section for it, or when the tarball check fails.
- **Versioning.** The package's own `version` in `package.json`, raised by hand in the pull request that should release, the ORM release candidate's own version until release 8.0, then `8.0.1-ea.0` (see the spec). From release 8.0 it follows ADR 330's convention for packages outside this repository.
- **Publish guards:** refuse a manifest whose `@prisma/orm-*` entries name a `-dev.` version, refuse while any `overrides` entry for the `prisma` CLI is present, refuse a version that is already published or does not sort above every published version apart from the old development builds, and, before release 8.0, refuse a version that differs from the release candidate its peers name (the last two since prisma/orm-extension-paradedb#8).
- **The CLI's version for an extension author.** Done in this repository's `prisma-8` skill (prisma/orm#31262): the extension and application flows say how to choose the `prisma` CLI's version.
- **`compat-dev.yml`.** Nightly, and by hand: install the newest `@prisma/orm-*` under the `dev` tag over the declared versions, build, typecheck, run all tests. On failure, open or update one issue in the new repository.
- **Upgrade path.** Write in `CONTRIBUTING.md` that moving to a new ORM release follows the `prisma-8` skill's extension-upgrade flow. Try it once from the current release candidate to the next, if one is out during this slice, and fix what the flow gets wrong in this repository's skill.
- **Onto release candidates through the upgrade flow.** When the next release candidate is out (the first one that contains what the source needs), move from the development build to it with the `prisma-8` skill's extension-upgrade flow, and keep following release candidates that way. The move onto the first suitable release candidate is part of the first release's pull request. The development-build run stays as the early warning. If the flow cannot start from a development build, fix the flow in this repository's skill.
- **The first release's pull request.** On the first release candidate that contains what the source needs and has a matching `prisma` CLI release: move the peers to that exact release candidate, remove the CLI overrides, set the version to that release candidate's version and add its changelog section. Its merge publishes. Afterwards, deprecate only what the Prisma ORM repository published under this name: `8.0.0-rc.1` to `8.0.0-rc.25` and their development builds, nothing from `8.0.0-rc.26` on. The two ranges in the new repository's `CONTRIBUTING.md` do exactly that (checked on 2026-12-01 with `semver.satisfies` against `rc.1`, `rc.25`, development builds, `rc.26`, `rc.100` and `8.0.1-ea.0`). The registry also holds `0.16.0`, `0.17.0` and their development builds, published from this repository in August 2026, which those ranges do not cover. They are just as unmaintained, so deprecate them too, with a third command for the range `>=0.16.0-0 <=0.16.0 || >=0.17.0-0 <=0.17.0` (checked the same way, with `includePrerelease` as `npm deprecate` matches: it matches those versions and their development builds and nothing else). Check any range this way before running it: `npm deprecate` matches development builds, so a range such as `<8.0.0` would also deprecate `8.0.0-rc.26` and later. The first release's pull request adds that command to `CONTRIBUTING.md`.
- **Check:** a dry run of `publish.yml` publishes nothing. Before the first release, `main` holds `0.0.0-unreleased`, and a dry run of it refuses at its first step, because that version is never released; no other refusal runs. (A dry run on 2026-11-29, before `0.0.0-unreleased` existed, stopped on the three refusals that cannot pass before the first release: no changelog section, development-build peers, and CLI overrides.) The first release's pull request gets a dry run of its real version, which must pass every refusal, including the version order and the version matching its peers' release candidate. The first real publish happens when that pull request merges. `compat-dev.yml` passes against today's `dev` build.

## Slice 4 (this repository): keep the framework's coverage without ParadeDB (merged with slice 5 in prisma/orm#31254)

**After this slice:** every framework property that only ParadeDB exercised here is also exercised by a test-only pack. ParadeDB's own checks stayed until slice 5, which merged with this slice in prisma/orm#31254 and removed them.

- **A test-only pack**, `test/integration/test/pack-fixture/` with a short README (like `contract-space-fixture/`), private and not published. It registers one index type with options (the index-type registry, ADR 210, and the PSL `@@index(type: …)` path) and one query operation whose result keeps its methods (the property `fns-parity.test-d.ts` checks only through ParadeDB's `paradeDbProximity`). No contract space: pgvector and PostGIS cover that.
- **New tests on the pack:** TypeScript narrowing of a pack's index types (a copy of `paradedb-bm25-narrowing.test.ts`); the PSL print round trip of an extension index type with options; `psl-index-type-options.integration.test.ts` moved onto the pack; the "keep the methods of a result" case of `fns-parity.test-d.ts` on the pack.
- **ParadeDB's rows** in the round-trip, `db sign` / `db migrate`, Prisma 7 extension-pack, declaration-emit, expression-registration, rendered-output, alter-type and types-module tests stayed until slice 5, and were removed in the same pull request, prisma/orm#31254.
- **Tests that name ParadeDB only as sample data** (`canonicalization.test.ts`, the telemetry tests): another extension's name.
- **Moved out of this project:** the SQL family's checks of index options and data-type parameters test `result instanceof type.errors`, so a validator from a pack on a second copy of arktype lets invalid values through. The review found the same defect in the arktype-json extension and in the framework's `dataTypeParamsProblem`. It is a bug fix of its own, on branch `bot/arktype-second-copy` with its own pull request (prisma/orm#31261); the framework part is prisma/orm#31314.
- **Check:** each repointed test fails when the framework code it covers is broken (plant the defect in the index-type registry, not in a widely used package), and passes again when reverted. Run only the touched test files locally; CI runs the rest.

## Slice 5 (this repository): remove ParadeDB (done first, ahead of slices 2 and 3)

**After this slice:** this repository has no ParadeDB code, tests or release entries. The new repository publishes the package once slices 2 and 3 are done.

**As built (2026-11-29).** prisma/orm#31251, merged the day before, had already stopped publishing the package from here: it deleted the published shell and the demo, the own-version code in the release plan, the Prisma 7 mapping of `pg_search` to the ParadeDB pack (Prisma 7's `pg_search` is now a plain database extension), and ParadeDB's mentions in the `prisma-8` skill, and recorded the package in `packages/9-public/removed-packages.json`. It kept the internal package `packages/3-extensions/paradedb` and its tests, and left what users are told to this project. This slice's pull request, rebased on it, does the rest:

- Deletes `packages/3-extensions/paradedb` and its entries in `architecture.config.json`, `scripts/list-error-codes.mjs` and the test packages' manifests.
- Deletes ParadeDB's tests here (the new repository runs them; slice 2) and its rows in the framework tests, whose coverage the test-only pack keeps (slice 4).
- Corrects `removed-packages.json`'s reason: the code is now maintained in `prisma/orm-extension-paradedb`.
- Updates in place the decision records and docs that still described ParadeDB as part of this repository (ADRs 210, 212, 239, 270, the Ecosystem subsystem doc, the migration domain doc, the error reference, the contract-space layout rule). ADRs 312 and 321 name ParadeDB as a pack that exists, which is true, and stay.
- The layout rule's migrations-only case no longer recommends `emptyContract` for a pack that installs a Postgres extension: ADR 312 says such a pack declares the extension in its own contract.
- Adds a no-op extension upgrade declaration, which the upgrade-coverage check requires for a change under `packages/3-extensions/`. The new repository's first release says what ParadeDB users install.
- Checked before deleting: after the replay base `5a526ee8a9`, `main` changed the three folders only by #31251's deletions and a README edit.

**The new repository's first release:** the first ORM release candidate after `8.0.0-rc.25` that contains what its source needs and has a matching `prisma` CLI release, published at that release candidate's version. The `prisma-8` skill finds that version on npm, like any extension published from another repository, and writes it.

## Close-out

- [ ] Verify each "Done when" item in [spec.md](spec.md) from fresh evidence.
- [ ] Move anything long-lived from this folder to `docs/` (the gaps found in the published packages go to the export-reduction work's list, or to tickets).
- [ ] Strip links to `projects/paradedb-extension-extraction/`.
- [ ] Delete this folder.
