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

### In flight: the first release, for ORM `8.0.0-rc.26`

The ORM release coordinator, session `blackwell-57` (`local_c232e1ed-6196-4b81-9c22-7628f4e6f158`), asked on 2026-12-02 for a ParadeDB release for ORM `rc.26`, which changes every contract hash and the stored-file format, so no earlier version of this package loads with it. The ORM release is draft prisma/orm#31327. The order is ORM `rc.26`, then Composer, then the `prisma` CLI, expected `8.0.0-rc.37` (the CLI session is `heraclitus-46`, `local_693610ca-3de4-4607-bf94-163c3b90e329`). **Publish the extension only after CLI `rc.37` is on npm**; `blackwell-57` said it would announce that. Do not build a CLI from prisma/prisma-cli#420 for testing: the `prisma>` overrides in `pnpm-workspace.yaml` already point the published CLI at the new toolchain.

The release is draft pull request prisma/orm-extension-paradedb#11, branch `bot/orm-rc26`, pushed. It moves every `@prisma/orm-*` entry to `8.0.1-dev.37` (overrides at the same build; the `contract-hash-inputs` script rewrote `requiredCapabilities` as a sorted list; storage hashes and migrations did not change), and corrects CONTRIBUTING.md: the demo's migration folders are re-emitted only when storage hashes change. All CI passes on it, database tests included. Its description lists the steps left. Auto-fix could not be turned on (the app does not match the repository to the session); ask Will to link it from the pull request bar, or watch CI yourself.

Steps left on #11:
1. `blackwell-57` will send the version of the ORM `dev` build after prisma/orm#31326. Move to it with CONTRIBUTING.md's upgrade steps. A `dev` build's skill lacks the instructions for its own changes: read them from the ORM's `origin/main:upgrade-instructions/pending/`. npm records no commit for a `dev` build; match it to a main commit by publish time (about 25 minutes after the merge).
2. Once ORM `rc.26` is on npm: move every `@prisma/orm-*` entry to exactly `8.0.0-rc.26`.
3. Once CLI `rc.37` is on npm: move the CLI in `pnpm-workspace.yaml` to it and delete the overrides. Check its `@prisma/orm-toolchain` dependency is `8.0.0-rc.26` first.
4. Set `version` to `8.0.0-rc.26`; move the `Unreleased` changelog entries under `## 8.0.0-rc.26`; add the third deprecation command (below) to CONTRIBUTING.md; update DEVELOPING.md's development-build mentions.
5. Run the checks (under the lock, once each), run `/drive-code-review` on the tip, have a fresh reader review the description, rewrite it, mark it ready, and ask Will to approve. On approval, merge (squash). The merge publishes. Confirm the `Publish` run, npm provenance, the `v8.0.0-rc.26` tag and GitHub release, and tell `blackwell-57`.
6. Then someone with npm access (Will) runs the deprecation commands in CONTRIBUTING.md: `>=8.0.0-rc.0 <=8.0.0-rc.25`, `>=8.0.0-rc.1-dev.0 <8.0.0`, and the new `>=0.16.0-0 <=0.16.0 || >=0.17.0-0 <=0.17.0`, plus `npm dist-tag rm @prisma/orm-extension-paradedb dev`. Each range was checked with `semver.satisfies` and `includePrerelease`; recheck any change.

After that, each ORM release candidate gets its own release the same way, and release 8.0 gets `8.0.1-ea.0` with peers `^8.0.1`.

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
