# Handover: maturity levels, version numbers and dependencies

Written 2026-11-30 by the session keithrichards-58, which ran this project. It is on the branch `handover-maturity-versions-keithrichards-58` (pushed to the `bot` remote, no pull request). Read it with `git fetch bot handover-maturity-versions-keithrichards-58 && git show FETCH_HEAD:projects/maturity-versions-and-dependencies/handover.md`.

Transcript of the session, for any detail this brief leaves out: `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-ga-compat-versions-and-levels-12e4c1/37a0ff4c-5718-4617-8c69-5e31e5399a8c.jsonl`. It is long; search it with `jq` for Will's messages (`select(.type=="user")`) rather than reading it whole.

## What the project is for

Prisma 8 publishes about 22 packages under `@prisma/orm-*` from prisma/orm. Before release 8.0 two problems had to be solved, because both become impossible to change once 8.0 ships:

1. **One copy of each package.** The ORM keeps registries of data types and operations inside its packages. Two copies of one package in an application do not see each other's entries. When the package for a database (`@prisma/orm-postgres`) installed the platform packages (framework, family, target, toolchain) as ordinary dependencies, Bun and Yarn installed two copies. So our packages now name each other as **peer dependencies**, and the application lists the platform packages itself. `prisma orm init` writes those lines. ADR 329 records this.
2. **A package's maturity is visible in its version and an API's name.** Each package has a level: GA, Release Candidate, Preview or Early Access. Its version carries the level (`8.3.0`, `8.3.0-rc.0`, `8.3.0-preview.0`, `8.3.0-ea.0`), and so do the ranges our packages put on each other and the npm tag it is published under. An API below its package's level carries the level in its name (`preview_search`, `rc_search`). ADR 330 records this. The levels live in `packages/0-shared/publish-surface/src/levels.ts`.

Release 8.0 is published as `8.0.1`, with patch 1 at every level, because `8.0.0-ea.0` would sort below the old `8.0.0-rc.N` and ranges would install old release candidates.

The project belongs to the compatibility stream, led by the session thucydides-56 (`local_3a52179f-44ee-4909-a23c-6e30572e1937`). Linear project: "Prisma 8 packages: maturity level in the version, one copy of each package", team Terminal.

Start by reading, on `main`: `projects/maturity-versions-and-dependencies/spec.md`, `plan.md` and `deferred.md`; ADR 329, ADR 330 and ADR 336; `docs/oss/versioning.md` and `docs/oss/releasing.md`; the `publish-npm-version` skill in `skills-contrib/`.

## What is done (all merged)

| Work | Pull request |
| --- | --- |
| Our packages name each other as peers; the application lists the platform packages | prisma/orm#31204 |
| Each package declares its level; versions, ranges and tags follow from it | prisma/orm#31212 |
| The written procedure for cutting release 8.0, and the policy that a fix ships in the next release (no patch to one package, no release branches) | prisma/orm#31236 |
| The API compatibility job compares each package at its own version at the last release, and a release publishes the versions it committed | prisma/orm#31240 |
| Development builds numbered as the upcoming release plus `-dev.N`; ParadeDB no longer published; release docs say how to change a level; the release skill knows levels | prisma/orm#31251 |

Two slices left the project: the public docs on prisma.io went to the stream's versioning-policy project (horace-65, TML-3988) and the GA docs stream; the per-release "How to upgrade" section was dropped, because after 8.0 an upgrade within Prisma 8 needs no changes for GA packages.

Development builds now look like this. `dev` sorts before every level word, so no range a user writes accepts one. The counter comes from `@prisma/orm-toolchain`'s `dev` tag (today `8.0.1-dev.15`).

| Root version | Development builds |
| --- | --- |
| `8.0.0-rc.<any>` | `8.0.1-dev.N` |
| `8.0.1` | `8.1.0-dev.N` |
| `8.1.0` | `8.2.0-dev.N` |

## What is left

Nothing can be done until a release is published. On 2026-11-30 `latest` is `8.0.0-rc.25` and main's root version is `8.0.0-rc.25`. The two pull requests that release 8.0 waited on (prisma/orm#31203, #31234) have merged.

1. **create-prisma's generated apps list the platform packages (TML-3956, Backlog).** create-prisma writes `package.json` itself and does not run `init`, so from the first release containing prisma/orm#31204 a Yarn app it generates would not load. `8.0.0-rc.25` does not contain it. The change lands in the create-prisma pull request that moves it to that release. The ticket and slice 6 in `plan.md` say what changes. Before building, give Will a short description of the change.
2. **The clean-up pull request right after release 8.0.** It must merge before the 8.1 release pull request, or CI fails on it. It removes: the release-candidate procedures and the "until release 8.0" halves of `docs/oss/releasing.md` and `versioning.md`; the expected release-plan tables (`scripts/fixtures/release-plan/8.0.1.txt` and `8.1.0.txt`) and the tests that stamp `8.0.1`; the two release-8.0 sentences in the `publish-npm-version` skill. Step 9 of the 8.0 procedure in `releasing.md` lists them.
3. **Close the project,** after TML-3956: check the spec's "done when" conditions, move the trial findings worth keeping into the docs, delete the project folder.
4. **Optional, not asked for:** the development-build counter reads one package's tag, so a publish that fails part-way can reuse a number. Recorded in `deferred.md`.

Also open in `deferred.md`, each needing Will's decision, not yours: whether polymorphism, marked "Experimental" in the scorecards, is GA at 8.0 or gets a lower-level name; whether to drop the init contribution's `peerPackages` field.

## Things that caught this session out

- **Do not build a design that has not been agreed.** Will agreeing that something is broken is not agreeing on its replacement. When he questions a design, answer and stop. This session started building a development-build format he had not agreed to.
- **A level change after 8.0 needs two commands** after editing `levels.ts`: `node scripts/set-version.ts <root version>` and `pnpm install --lockfile-only`. CI's `scripts/release-plan-workspace.test.ts` compares the committed manifests with the plan. Lowering below GA happens only in a release pull request; GA never goes down within Prisma 8.
- **Never publish under the `beta` tag** while a release has no tag, or while a raised level waits for its release (`docs/oss/releasing.md`).
- **The merge queue clears auto-merge on enqueue,** and a branch in the queue rejects pushes. Watch `mergeQueueEntry` through GraphQL, not `autoMergeRequest`.
- **A bash hook rejects any command whose text contains the bare npm name.** Write such text with the Write tool and commit with `git commit -F <file>`.
- **The `prisma` tool is versioned in prisma/prisma-cli,** on its own `8.0.0-rc.N` counter (today `8.0.0-rc.36`). It does not follow the ORM's number (ADR 329, "The `prisma` command-line tool").

## Working rules for this project

Drive process. Implementers on Opus at medium effort, reviewers on Opus at high effort, passed explicitly. `/drive-code-review` (no walkthrough) on the tip before asking for review; docs also get the doc-review skill. A pull request description gets a fresh-reader review. Plan updates ride in the pull request whose work they describe. Run heavy commands through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`, and never whole suites locally. Close the Linear ticket after merge. Push through the `bot` remote.
