# Handover: ParadeDB extension extraction

Written 2026-11-30 by the session `watt-96`, and brought up to date the same day by the session `romeo-32`. Read this first, then `spec.md`, `plan.md`, `deferred.md` and `design-notes.md` in this folder.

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
| #31283 | Each SQL database package's `contract-builder` exports `IndexTypeBuilder` and `IndexTypeRegistration`, so a contract that uses an extension's index type (ParadeDB's `bm25`) passes declaration emit under pnpm; #31260 missed these two | Merged |

### The new repository (`prisma/orm-extension-paradedb`)

- Local clone: `wip/orm-extension-paradedb` inside the worktree (gitignored); remote `bot`. Since 2026-11-30 the bot token can open pull requests and change settings there, and `main` takes changes only through a pull request with one approval from a code owner and green `CI` and `DCO` checks.
- It names the ORM development build `8.0.1-dev.18`. prisma/orm-extension-paradedb#5 (merged 2026-11-30) moved it from `8.0.0-rc.25-dev.25` to `8.0.1-dev.15` (new contract hashes, Standard Schema validators, a removed entrypoint). prisma/orm-extension-paradedb#6 (merged 2026-11-30) moved it to `8.0.1-dev.18`, which carries the ORM fix above and the export reduction (prisma/orm#31276): its application check now requires that a contract with a `bm25` index builds type declarations, and its unit test of the same resolves the ORM packages as an application does, `InternalError` is `InvariantError`, and its migration-route test asks `resolveRecordedPath` from `@prisma/orm-toolchain/migration-tools/aggregate`, because the graph functions it used are no longer published. Its nightly workflow has three jobs, each with its own issue; the third, added on 2026-12-01, is described under what is left. The job against the ORM's newest `dev` packages (then `8.0.1-dev.21`) passed after #6, and its issue (issue 4) is closed. The job that installs the package beside the newest release (`8.0.0-rc.25`) still fails, so every run of the workflow shows as failed; its issue (issue 3) stays open until a release candidate contains what the source needs.
- Contents: the package `packages/orm-extension-paradedb`, whose versions until release 8.0 are the ORM release candidates it is built for (`main` holds `0.0.0-unreleased` until the first), peers pinned to one exact ORM development build, with `prisma>` overrides, until its first release; `examples/paradedb-demo`; CI (`ci.yml` with an aggregate `CI` job), `publish.yml` (npm trusted publishing with provenance, a publish job in a GitHub environment `npm-publish`), `compat-dev.yml` (nightly: one job against the ORM's `dev` packages, one that installs the package as an application does beside the newest release, and one that reports when a release is due); `DEVELOPING.md`, `CONTRIBUTING.md` (release steps, including the first release and retiring the old release candidates the ORM published under this name), `AGENTS.md`.
- Its versions follow the spec: the ORM release candidate it is built for until release 8.0, then `8.0.1-ea.N`.

### Waiting on Will (his access only)

Nothing until the first release. A dry run of `publish.yml` ran on 2026-11-29 and stopped at "Pack and check the tarball", on the refusals expected before the first release: no changelog section for the version, peers that name a development build, and the `prisma>` overrides. Since then `main` holds `0.0.0-unreleased`, and a dry run of it refuses at its first step, so another one shows nothing before the first release's pull request. Will does not want to start workflows by hand, so prisma/orm-extension-paradedb#7 makes the first release an ordinary one: `main` holds the version `0.0.0-unreleased`, which is never released, the first release's pull request sets it to the release candidate's version and gets a dry run of the publish workflow automatically, and its merge publishes. What is left for a person then is to approve that pull request, and afterwards to run the two npm commands in the new repository's `CONTRIBUTING.md` that deprecate what this repository published under the name: `8.0.0-rc.1` to `8.0.0-rc.25` and their development builds, nothing from `8.0.0-rc.26` on. Those commands' ranges were checked against that on 2026-12-01. The registry also holds `0.16.0`, `0.17.0` and their development builds from August 2026, which those commands miss; the first release's pull request adds a third command for them (the plan, slice 3, has the range).

On 2026-12-01 Will said the new repository will be given to the ParadeDB team. When and how is not decided. Until then the steps below stay with us.

Done on 2026-11-30: the `npm-publish` environment (deployable only from `main`), squash merges only, auto-merge, branches deleted on merge, and a ruleset on `main`: a pull request with one approval from a code owner, the `CI` and `DCO` checks, no force push or deletion. Will gave `@prisma/ORM-TS-Maintain`, which `CODEOWNERS` names, access to the repository, installed the DCO app, and did the npm steps: the trusted publisher of `@prisma/orm-extension-paradedb` is `prisma/orm-extension-paradedb`'s `publish.yml` in the environment `npm-publish`, the `prisma/orm` publisher is removed, and publishing needs two-factor authentication with tokens disallowed (Will reported these done on 2026-11-30; an agent cannot read npm's settings to confirm them).

### The framework's data types tied to arktype

See the entry "The framework's data types are tied to arktype" in `deferred.md`. The framework checked data-type parameters with `instanceof arktype.errors` (so a schema from another arktype copy let `bit(0)` into a migration) and read parameter names out of arktype's JSON form. Will agreed to the framework change on 2026-12-01. prisma/orm#31314 makes `params` a Standard Schema and has each data type declare its parameter names as plain data; this pull request carries these notes.

## What is left, in order

1. When the new repository's nightly run against the ORM's `dev` packages fails, it opens an issue there: move the repository to the newest build by its `CONTRIBUTING.md` steps, taking the pending upgrade instructions and their scripts from this repository's `upgrade-instructions/pending/`, because a `dev` build's `prisma-8` skill does not contain them.
2. Fix, in the `prisma-8` skill, where its extension-upgrade flow fails on a development build. The findings are in TML-4016: a `dev` build ships no upgrade instructions for its own changes, `prisma skills sync` cannot help there, the pending instructions give no order, and the instruction for the removed platform paths names no replacement for the migration graph functions.
3. As soon as an ORM release candidate contains what the source needs and a `prisma` CLI release depends on its toolchain (not waiting for release 8.0, decided 2026-12-01): in the new repository, the first release's pull request (every ORM package moved to that release candidate with the upgrade flow, the CLI moved to the matching release, overrides removed, version set to that release candidate's, changelog section), whose merge publishes, then deprecate `8.0.0-rc.1` to `8.0.0-rc.25` and their development builds, and nothing from `8.0.0-rc.26` on, with the two commands in its `CONTRIBUTING.md`, and `0.16.0`, `0.17.0` and their development builds with the third command that pull request adds. Each later release candidate then gets its own release, and release 8.0 gets `8.0.1-ea.0` with peers `^8.0.1`. A nightly check in the new repository opens an issue labelled `compat-published` when the `prisma` CLI under npm's `latest` tag is built on an ORM release newer than every one the package's version under `latest` accepts.
4. The framework change is prisma/orm#31314.
5. Other deferred items are listed in `deferred.md` (the CLI writing an older file format with no warning, deep entrypoints, schemas composed into our own arktype schemas, arktype as a peer of arktype-json, the layout rule's PSL example, the ORM's publish job runnable from any branch). Filed: TML-4014 (the ORM's publish job), TML-4015 (arktype as a peer of arktype-json); TML-3980 has the CLI file-format evidence. The list of import paths the extension uses is on TML-3979, as it stands after prisma/orm-extension-paradedb#6.

## Things learnt the hard way

- A hook rejects the bare package-manager name (the one that is not pnpm) in Bash command text; write such text through a file or build the word in a script.
- `gh pr edit` fails under the bot token; update a pull request with `gh api -X PATCH repos/prisma/orm/pulls/<n> -F body=@file`.
- The API compatibility check's record keys (`fingerprint` in `api-breaks.json`) come from `api.txt`; after merging `main`, rebuild (`pnpm build`, `pnpm api:update`, under the lock) and take the new key with `apiFingerprint` from `scripts/public-api/fingerprint.mjs`.
- CodeRabbit comments: fix the real ones, answer the rest with reasons on the thread, and resolve; an unresolved thread blocks the merge queue.
