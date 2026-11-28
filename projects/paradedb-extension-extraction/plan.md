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

## Slice 2: tests and CI

**After this slice:** every pull request in the new repository runs the full set of checks, including tests against a real ParadeDB database.

- **Unit tests.** The four test files move with the package. The ones that import internal modules (`migration-tools/constants`, `/hash`, `/migration-graph`, `sql-contract/canonicalization-hooks`, `sql-operations`) are rewritten against published entrypoints, or the assertion is rewritten to go through what a user can call.
- **Tests that move here from this repository**, because they test ParadeDB rather than the framework: `paradedb-bm25-narrowing.test.ts`, the ParadeDB case of `fns-parity.test-d.ts`, the ParadeDB declaration-emit source, and the ParadeDB rows of the PSL round-trip and Prisma 7 extension-pack tests where they check ParadeDB's own output.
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
- **`compat-dev.yml`.** Nightly, and by hand: install the newest `@prisma/orm-*` under the `dev` tag over the declared versions, build, typecheck, run all tests. On failure, open or update one issue in the new repository.
- **Upgrade path.** Write in `CONTRIBUTING.md` that moving to a new ORM release follows the `prisma-8` skill's extension-upgrade flow. Try it once from the current release candidate to the next, if one is out during this slice, and fix what the flow gets wrong in this repository's skill.
- **Check:** a dry run of `publish.yml` on a branch passes and publishes nothing. `compat-dev.yml` passes against today's `dev` build.

## Slice 4 (this repository, in parallel): keep the framework's coverage without ParadeDB

**After this slice:** no framework test here imports `@internal/extension-paradedb`.

- **A test-only pack** under `test/` (private, not published) that registers one index type with options and one query operation, with a small contract space. It is the smallest pack that exercises the index-type registry (ADR 210) and the PSL `@@index(type: …)` path.
- **Repoint the tests that test the framework:** `psl-index-type-options.integration.test.ts`, `sql-expression-registration.test.ts`, `rendered-output-types.test.ts`, `postgres-alter-type-check.test.ts`, `extension-packs.db-sign-migrate.e2e.test.ts`, `prisma7-source/extension-packs.integration.test.ts`, `every-postgres-contract-roundtrip.integration.test.ts`, the declaration-emit test's mixed source. Use pgvector where it already covers what the test needs, the test-only pack where only an index type will do.
- **Tests that name ParadeDB only as sample data** (`canonicalization.test.ts`, the telemetry tests, the emitter's export list): change the sample to another name or drop the line.
- **Check:** each repointed test fails when the framework code it covers is broken (plant the defect in the index-type registry, not in a widely used package), and passes again when reverted. Run only the touched test files locally; CI runs the rest.

## Slice 5 (this repository): remove ParadeDB, then publish from the new repository

**After this slice:** this repository has no ParadeDB package, and `@prisma/orm-extension-paradedb@0.18.0` is on npm from the new repository.

- **Delete** `packages/3-extensions/paradedb`, `packages/9-public/@prisma/orm-extension-paradedb`, `examples/paradedb-demo`, and their entries in `architecture.config.json`, `shells.ts`, `levels.ts` (and its tests), the release-plan fixtures and tests, `all-shells-tarball.test.ts`, `list-error-codes.mjs`, `test/e2e/framework/package.json`, `test/integration/package.json`, and the lockfile (through `pnpm install`).
- **Documentation, updated in place** to say the package is published from its own repository: ADRs 210, 212, 239, 242, 270, 308, 312, 313, 321 and 330 (read each whole first, following `adr-writing.mdc`), the Ecosystem subsystem doc, the migration domain README, the glossary, `versioning.md`, `releasing.md` (step 3 takes its "removed" branch), the package naming conventions, `capabilities.md`, the error reference (ParadeDB's codes move to the new repository's docs; this page points there), the root `README.md`, `contract-space-package-layout.mdc` (it names ParadeDB as a layout example; point at pgvector), and the Postgres target's comments that name it.
- **The `prisma-8` skill:** the upgrade flows say the package is published from its own repository with its own versions; the contract reference's ParadeDB usage moves to the package README. Old per-release upgrade guides under `upgrading/` and `upgrade-instructions/releases/` stay as they are.
- **Release notes:** a pending entry for the next release saying the package is now maintained at `prisma/orm-extension-paradedb`, its users write `^0.18.0`, and nothing else changes for them.
- **Order on the day:** mark this pull request ready; once approved, merge the new repository's release pull request (version `0.18.0`) and confirm the publish and its provenance on npm; then merge this one; then Will removes this repository as a trusted publisher for the package.
- **Check:** a fresh app outside both repositories installs `@prisma/orm-postgres` and `@prisma/orm-extension-paradedb@0.18.0`, emits a contract with a BM25 index, applies the migrations to the pinned ParadeDB image and runs a ranked search. `git grep -i paradedb` here shows only the places listed above as intended (the Prisma 7 mapping, old release notes and upgrade guides, the changelog, and the docs that point to the new repository).

## Close-out

- [ ] Verify each "Done when" item in [spec.md](spec.md) from fresh evidence.
- [ ] Move anything long-lived from this folder to `docs/` (the gaps found in the published packages go to the export-reduction work's list, or to tickets).
- [ ] Strip links to `projects/paradedb-extension-extraction/`.
- [ ] Delete this folder.
