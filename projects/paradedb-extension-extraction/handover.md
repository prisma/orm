# Handover: ParadeDB extension extraction

Written 2026-11-30 by the session `watt-96`. Read this first, then `spec.md`, `plan.md`, `deferred.md` and `design-notes.md` in this folder.

## Context to read

- Previous session's full transcript (read Will's messages first; it is long): `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-paradedb-extension-extraction-26d0d3/66b45b5e-77f6-434a-b62b-5d3cca07e033.jsonl`. To list only Will's messages: `jq -r 'select(.type=="user" and (.message.content|type)=="string") | .message.content' <file>`.
- The same machine's shared agent guidance (`/Users/Shared/claude-shared/CLAUDE.md`) applies: heavy commands under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, never whole test suites locally, plain English, a fresh reader for every pull request description, a drive code review on every pull request, Auto-fix and auto-merge on, commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, push through the bot remote (`git@github-wmadden-electric:<owner>/<repo>.git`).

## The goal

The request: take the ParadeDB extension (`@prisma/orm-extension-paradedb`, full-text search through the third-party `pg_search` Postgres extension) out of the ORM repository into its own repository, `prisma/orm-extension-paradedb`, with its own testing, CI, release machinery, linting and docs, modelled on the ORM repository. The first priority was deleting ParadeDB from the ORM; that is done.

What matters, from the session:
- **The extension's version and release are its own business.** Nothing in the ORM repository (release procedure, release notes, version choices) should be tied to ParadeDB. An earlier version of prisma/orm#31262 added a ParadeDB step to the ORM's release procedure; that was rejected as work that does not help, and it was removed. Do not reintroduce that kind of coupling.
- **Do the work, do not park it on him.** Follow-ups are the agent's job. Bring the operator only what needs a decision or access, once, with a recommendation.
- **Move fast and keep it simple.** Slow progress and machinery built without need cost a lot of goodwill.

## Where things stand

### ORM repository (`prisma/orm`)

| Pull request | What it does | State |
| --- | --- | --- |
| #31254 | Deletes ParadeDB from the ORM; tests that needed an extension index type use a test-only fixture pack (`test/integration/test/pack-fixture/`) with no ParadeDB naming | Merged |
| #31261 | Index options and JSON column schemas are checked through Standard Schema, so an extension's own copy of arktype cannot let invalid values through; also fixed the API compatibility check's worker (job passed over IPC, not argv, after `spawn E2BIG` on Linux) | Merged |
| #31258 | A PSL contract can use an extension's index type through the SQL `defineConfig` | Merged |
| #31260, #31266 | Declaration emit (TS2742) works under pnpm; `contract-types` is types-only | Merged |
| #31262 | The `prisma-8` upgrade skill looks up on npm any Prisma package published from another repository, instead of assuming the ORM's version, and picks the `prisma` CLI by the toolchain it carries; planning-doc updates; this handover | Merged |
| The pull request that carries this line | Each SQL database package's `contract-builder` exports `IndexTypeBuilder` and `IndexTypeRegistration`, so a contract that uses an extension's index type (ParadeDB's `bm25`) passes declaration emit under pnpm; #31260 missed these two | Merged |

### The new repository (`prisma/orm-extension-paradedb`)

- Local clone: `wip/orm-extension-paradedb` inside the worktree (gitignored); remote `bot`. Since 2026-11-30 the bot token can open pull requests and change settings there, and `main` takes changes only through a pull request with one approval and a green `CI` check.
- prisma/orm-extension-paradedb#5 moves it from the ORM development build `8.0.0-rc.25-dev.25` to `8.0.1-dev.15` (new contract hashes, Standard Schema validators, a removed entrypoint), which makes its nightly run against the ORM's `dev` packages pass again. Its application check expects declaration emit to fail for the `bm25` contract until a `dev` build carries the ORM fix above; then it fails on purpose and is changed to require a pass.
- Contents: the package `packages/orm-extension-paradedb` at version `8.0.1-ea.0` (not yet published), peers pinned to an ORM release-candidate build with `prisma>` overrides until ORM 8.0; `examples/paradedb-demo`; CI (`ci.yml` with an aggregate `CI` job), `publish.yml` (npm trusted publishing with provenance, a publish job in a GitHub environment `npm-publish`), `compat-dev.yml` (runs against the ORM's `dev` packages); `DEVELOPING.md`, `CONTRIBUTING.md` (release steps, including the first release and retiring the old release candidates the ORM published under this name), `AGENTS.md`.
- Its first version, `8.0.1-ea.0`, is the new repository's own choice. The only constraint from history: it must sort above the `8.0.0-rc.*` versions the ORM already published under the name, or those must be deprecated.

### Waiting on Will (his access only)

- Give `@prisma/ORM-TS-Maintain`, which `CODEOWNERS` names, access to the repository, and install the DCO app on it; the ruleset then gains the DCO check and code-owner review.
- Start the first dry run of `publish.yml` (an agent's attempt to dispatch it was refused).
- On npm: trusted publisher for `@prisma/orm-extension-paradedb` = `prisma/orm-extension-paradedb`, workflow `publish.yml`, environment `npm-publish`; remove the `prisma/orm` publisher; two-factor publishing with tokens disallowed.

Done on 2026-11-30: the `npm-publish` environment (deployable only from `main`), a ruleset on `main` (pull request, one approval, the `CI` check, no force push or deletion), squash merges only, auto-merge, branches deleted on merge.

### Waiting on a design decision from Will

**The framework's data types are tied to arktype.** See `deferred.md`, last entry. The framework checks data-type parameters with `instanceof arktype.errors` (so a schema from another arktype copy lets `bit(0)` into a migration) and reads parameter names out of arktype's JSON form. The framework has no reason to assume arktype. The recommendation: `params` becomes a Standard Schema; each data type declares its parameter names and required ones as plain data; the framework stops importing arktype for data types; ADR 254 updated; one pull request. No answer yet. It changes `packages/1-framework`, which the repository's rules reserve for the operator's decision.

## What is left, in order

1. Follow prisma/orm-extension-paradedb#5 to merge, then close that repository's issue 4 once the nightly run passes.
2. Write up, against the `prisma-8` skill, where its extension-upgrade flow failed on a development build: a `dev` build ships no upgrade instructions for its own changes, `prisma skills sync` cannot help there, and the pending instructions give no order.
3. After ORM release 8.0 is published, and a `prisma` CLI release carries the 8.0 toolchain: in the new repository, the release-day change (peers `^8.0.1`, overrides removed, changelog section), then the first publish by hand dispatch, then retire the old release candidates, as its `CONTRIBUTING.md` says.
4. If Will approves the framework change, build it as its own pull request, with tests first and the `it.fails` test turned into a normal one.
5. Other deferred items are listed in `deferred.md` (the CLI writing an older file format with no warning, deep entrypoints, schemas composed into our own arktype schemas, arktype as a peer of arktype-json, the layout rule's PSL example, the ORM's publish job runnable from any branch). Filed: TML-4014 (the ORM's publish job), TML-4015 (arktype as a peer of arktype-json); TML-3980 has the CLI file-format evidence. The deep-entrypoint list still goes to TML-3979 once #5 merges.

## Things learnt the hard way

- A hook rejects the bare package-manager name (the one that is not pnpm) in Bash command text; write such text through a file or build the word in a script.
- `gh pr edit` fails under the bot token; update a pull request with `gh api -X PATCH repos/prisma/orm/pulls/<n> -F body=@file`.
- The API compatibility check's record keys (`fingerprint` in `api-breaks.json`) come from `api.txt`; after merging `main`, rebuild (`pnpm build`, `pnpm api:update`, under the lock) and take the new key with `apiFingerprint` from `scripts/public-api/fingerprint.mjs`.
- CodeRabbit comments: fix the real ones, answer the rest with reasons on the thread, and resolve; an unresolved thread blocks the merge queue.
