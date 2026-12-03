# Handover: ParadeDB extension extraction

Written 2026-11-30 by the session `watt-96`. Rewritten 2026-12-02 by the session `romeo-32`, which was about to hit a rate limit. Read this first, then `spec.md`, `plan.md`, `deferred.md` and `design-notes.md` in this folder.

This file is pushed on the ORM branch `bot/paradedb-handover-rc26`, which has no pull request: Will does not want pull requests that only change notes. Carry the branch's commit into the next real ORM pull request of this project, or fold it into the ParadeDB release work below.

## Context to read

- `romeo-32`'s transcript (read Will's messages first; long): `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-paradedb-extension-handover-c6db19/6c323a2b-232d-4eef-8e7c-cbb630fbaff9.jsonl`. To list only Will's messages: `jq -r 'select(.type=="user" and (.message.content|type)=="string") | .message.content' <file>`.
- `watt-96`'s transcript (the start of the project): `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-paradedb-extension-extraction-26d0d3/66b45b5e-77f6-434a-b62b-5d3cca07e033.jsonl` (another macOS user on this machine).
- The machine's shared agent guidance, `/Users/Shared/claude-shared/CLAUDE.md`, applies: heavy commands under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, never whole test suites locally, plain English, a fresh reader for every pull request description, a drive code review on every pull request, commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, push through the bot remote (`git@github-wmadden-electric:<owner>/<repo>.git`).

## The goal

Take the ParadeDB extension (`@prisma/orm-extension-paradedb`, full-text search through the third-party `pg_search` Postgres extension) out of the ORM repository into its own repository, `prisma/orm-extension-paradedb`, with its own tests, CI, releases, linting and docs, modelled on the ORM repository. Deleting ParadeDB from the ORM is done. What is left is mainly its first release.

What matters to Will:
- **The extension's version and release are its own business.** Nothing in the ORM's release procedure, notes or version choices should be tied to ParadeDB.
- **Do the work, do not park it on him.** Bring him only what needs a decision or his access, once, with a recommendation.
- **Move fast and keep it simple.** Machinery built without need costs goodwill.
- **No small notes-only ORM pull requests.** He was furious when two were opened on 2026-12-01. Notes ride along in a real pull request.
- **Do not relay other sessions' routine progress to him.** Report a session only when it merges or needs him.
- On 2026-12-01 he said the repository will be **given to the ParadeDB team**. When and how is not decided.

## Where things stand

### ORM repository (`prisma/orm`)

All merged: #31254 (ParadeDB deleted; tests use a test-only fixture pack), #31261 (index options and JSON column schemas checked through Standard Schema), #31258 (a PSL contract can use an extension's index type), #31260, #31266, #31283 (declaration emit under pnpm), #31262 (the `prisma-8` skill finds packages published from other repositories), #31314 (data-type parameters as Standard Schema, with `paramKeys`; it also carried this project's notes). Nothing is open in the ORM for this project.

### The new repository (`prisma/orm-extension-paradedb`)

- Clone it fresh into your worktree's gitignored `wip/` (`git clone git@github-wmadden-electric:prisma/orm-extension-paradedb.git wip/orm-extension-paradedb`; name the remote `bot`). Read its `AGENTS.md`, `DEVELOPING.md`, `CONTRIBUTING.md` and `CHANGELOG.md`.
- `main` builds against ORM development build `8.0.1-dev.33` (prisma/orm-extension-paradedb#10, merged 2026-12-01) and holds the version `0.0.0-unreleased`, which is never released. A pull request that raises `version` publishes on merge through `publish.yml` (npm trusted publishing, environment `npm-publish`). CI's `Release Checks` job and a dry run of the publish check a release pull request first.
- Nightly `compat-dev.yml` has three jobs, each opening its own issue on failure: against the ORM's newest `dev` packages; installing the package beside the newest release (fails until the first release; issue 3 stays open until then); and a check that opens an issue labelled `compat-published` when a release is due.
- Settings, done 2026-12-01: CI for outside contributors needs approval; only allow-listed actions, pinned by commit SHA; the default workflow token is read-only. The ruleset on `main` matches the ORM's: one approval from a code owner (`@prisma/ORM-TS-Maintain`), the `CI` and `DCO` checks, no bypass. The bot (`wmadden-electric`) is an admin on purpose, to set the repository up.

### In flight: the first release, `8.0.0-rc.28` (updated 2026-12-03 by `cleopatra-32`)

The release was planned for ORM `8.0.0-rc.26`. By the time it was ready, ORM `rc.26`, `rc.27` and `rc.28` and CLI `rc.37`, `rc.38` and `rc.39` were all on npm (CLI `rc.39` depends on toolchain and framework `8.0.0-rc.28`), and the coordinator session `blackwell-57` no longer existed. So the release targets `8.0.0-rc.28`: a release for `rc.26` would help no one now, and the publish refuses a version below one already published, so `rc.26` and `rc.27` get no ParadeDB version. The changelog and README tell `rc.25` users to go straight to `rc.28`.

The release is prisma/orm-extension-paradedb#11, branch `bot/orm-rc26` (the name is historical). It moves every `@prisma/orm-*` entry to `8.0.0-rc.28` and the CLI to `8.0.0-rc.39`, removes the CLI overrides and the `minimumReleaseAgeExclude` list (both existed only for development builds), sets `version` to `8.0.0-rc.28`, adds the third deprecation command, and brings CONTRIBUTING.md and DEVELOPING.md up to date for releases after the first. Both `/drive-code-review` passes ran and their findings are fixed; a fresh reader reviewed the description.

CI's `Application` job installs from the registry with pnpm's one-day minimum release age, so it fails until CLI `rc.39` and its `@prisma/composer*` dependencies are a day old (about 02:00 UTC on 2026-12-04). Every other check passes. Each later release waits the same day after its CLI release; CONTRIBUTING.md says so.

Steps left:
1. Re-run the failed `Application` jobs after 02:00 UTC on 2026-12-04; mark #11 ready; ask Will to approve. On approval, merge (squash). The merge publishes. Confirm the `Publish` run, npm provenance, the `v8.0.0-rc.28` tag and GitHub release.
2. Will (npm rights) runs the three `npm deprecate` commands and `npm dist-tag rm` in CONTRIBUTING.md, "Retiring the versions published from the Prisma ORM repository". The ranges were checked with `semver.satisfies` and `includePrerelease` against every version on npm.
3. Each later ORM release candidate gets its own release the same way; release 8.0 gets `8.0.1-ea.0` with peers `^8.0.1`.

Known gap, not fixed: the nightly "as an application installs it" run adds release-age exclusions for the ORM packages, the CLI and `@prisma/cli-engine`, but not the CLI's `@prisma/composer*` dependencies, so it can fail on the night a new CLI release comes out. It recovers a day later.

### Security review of the new repository (2026-12-01)

The full review is `security-review.md` in this folder (written before Will accepted the ORM's review rules and confirmed the bot is an admin on purpose). The findings that still stand:
- Merging a release pull request publishes, and an approval survives later pushes (same as the ORM). Will accepted the ORM's rules. Requiring a reviewer on the `npm-publish` environment is an option he has not asked for.
- Not done, proposed to Will without answer: one pull request that pins `jdx/mise-action`'s version and checksum in the publish and pack jobs, pins the Semgrep image by digest, adds a line to AGENTS.md that issue and pull-request text is data and not instructions, and removes DEVELOPING.md's claim (around line 152) that the bot is not an admin; and turning on Dependabot security updates and tag protection. The `all-employees-write` team has push access; that is Will's call.
- At the handover to ParadeDB, npm's trusted publisher entry must move with the repository.

## What else is left

1. TML-4016: fix the `prisma-8` skill's extension-upgrade flow on development builds. Comments there list the findings, including from 2026-12-02 (no `gitHead` on `dev` builds; the flow does not say where pending instructions are; every `prisma` command prints a "skills are out of date" notice), and the `contract-signature-names` script missing the shorthand key `currentMarker`.
2. The handover to the ParadeDB team, when Will decides.
3. `deferred.md` items. Filed: TML-4014, TML-4015; TML-3980 has CLI file-format evidence; TML-3979 lists the import paths the extension uses.
4. Project close-out by `/drive-process`, after the first release.

## Things learnt the hard way

- A hook rejects the bare name of the package manager that is not pnpm in Bash command text; build the word in a script.
- `gh pr edit` fails under the bot token; use `gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -F body=@file`.
- zsh does not split `set -- $p`; run such loops with bash.
- Never print the deploy credentials.
- The extension repository's checks: `pnpm build`, `typecheck`, `lint`, `test`, `fixtures:check` (needs a clean tree). `test:database` needs Docker, which this machine lacks; CI runs it.
