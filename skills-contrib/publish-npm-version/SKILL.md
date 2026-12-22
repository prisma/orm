---
name: publish-npm-version
description: >-
  Cuts the next release of Prisma 8, which is always a new minor: bumps
  the root package.json version (8.0.1 → 8.1.0), writes each published
  package's version from its maturity level, and opens a PR titled
  "chore(release): bump to <next-version>". When the maintainer merges the
  PR, the `Publish to npm` workflow runs automatically and publishes every
  package at its planned version and npm tag, plus a matching GitHub
  Release. Also prepares the matching prisma/web docs-site PR from the same
  release notes, to merge once the release is published. Use when a
  maintainer asks to "cut the next release", "bump to the next version",
  "open a release PR", or "prepare a publish PR".
---

# Publish next npm version

## Audience

Maintainers of Prisma 8 who have permission to push branches and open PRs in the repository. The skill is invoked locally by the maintainer; it does **not** run as a GitHub Action. Running locally is what makes the resulting PR trigger CI normally — PRs opened by a workflow's `GITHUB_TOKEN` do not, which defeats the point of cutting a reviewable release.

## Background reading

Read [`docs/oss/releasing.md`](../../docs/oss/releasing.md) before running this skill. It covers:

- The source-of-truth model (root `package.json` `version`).
- Each published package at the version the release plan gives it from the root version and the package's level in `levels.ts`: `8.1.0` for a Generally Available (GA) package and `8.1.0-ea.0` for an Early Access one.
- That a release is a new minor of Prisma 8, such as `8.1.0`. Release 8.0 is the exception: it is cut once, as `8.0.1`, by its own procedure.
- The npm tags (`latest`, `next`, `ea` / `preview` / `rc`, `dev`, `beta`): a release is published under `next`, and a later run of the same workflow, with `promote-version` set, promotes it to `latest` once Composer and the `prisma` CLI that go with it are released.
- How to change a package's level. A level below GA can be lowered only in a release pull request.
- The full release procedure (this skill covers steps 1-2; merging the PR is the publish trigger, and promoting the release to `latest` is a separate, later step).
- That there are no patch releases: a fix ships in the next release, which is cut early when the fix cannot wait.

This SKILL.md covers steps 1-2 — opening the bump PR, assembling upgrade guides, and driving the release notes. Merging (step 3) stays the human gate. Read the canonical [upgrade instruction lifecycle](../../upgrade-instructions/README.md) for fragment storage, synthesis, archives, and coverage-check modes.

## Pre-flight

The skill does **not** require the maintainer to be on `main` or to have a clean working tree — it does all the work in a fresh worktree off `origin/main`, so the maintainer's current worktree (typically a feature branch in `worktrees/<feature>/`) is left undisturbed.

Before invoking this skill, confirm:

1. The maintainer can fetch from `origin` (`git fetch origin main` succeeds).
2. You are ready to draft the release notes for this bump. The [`draft-release-notes`](../draft-release-notes/SKILL.md) skill (invoked in step 8 below) enumerates the merged PRs since the previous actual published stable/RC tag and lists every change to behaviour by kind — including any breaking changes — so this no longer rests on the maintainer's unaided recollection. If you already know of an in-flight breaking change that must be called out, note it so the authoring step gives it prominence.

If either precondition is unmet, stop and surface the issue. Do **not** try to auto-resolve.

## Procedure

1. **Fetch and determine the target version.** Run `git fetch origin main`, then read the current root `version` from `origin/main`. The next version follows the release-bump rules in [`scripts/determine-version-utils.ts`](../../scripts/determine-version-utils.ts): an RC base advances its counter (`8.0.0-rc.1` → `8.0.0-rc.2`), a pre-8 stable base transitions onto the RC line (`0.17.0` → `8.0.0-rc.1`), a stable 8.x base advances the minor.

   ```bash
   git fetch origin main
   CURRENT=$(git show origin/main:package.json | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0,"utf8")).version)')
   NEXT=$(node -e "import('./scripts/determine-version-utils.ts').then(m => process.stdout.write(m.computeNextReleaseVersion(process.argv[1])))" "$CURRENT")
   echo "$CURRENT → $NEXT"
   ```

   For release 8.0 itself, set `NEXT=8.0.1` by hand. The helper cannot leave the release candidates: from `8.0.0-rc.N` it returns the next release candidate. [The releasing page](../../docs/oss/releasing.md#procedure-release-80) has the whole procedure for that release.

   (`$NEXT` is only for naming the branch and PR — the authoritative bump in step 3 recomputes it inside the fresh `origin/main` worktree. The command above runs the helper from *your* checkout, which may be older than `origin/main`; step 3 therefore ends by verifying the two agree.)

2. **Create a fresh worktree off `origin/main`.** Use the convention `release/<version>` for both the branch and the sibling worktree path:

   ```bash
   git worktree add -b "release/$NEXT" "../release-$NEXT" origin/main
   cd "../release-$NEXT"
   ```

   This is what makes the skill safe to invoke from any worktree: the bump happens against a fresh checkout of `origin/main`, not against the maintainer's current branch. The branch name encodes the target version so reviewers can tell at a glance what the PR ships.

3. **Bump.** From the new worktree, run `pnpm bump-version`. (For release 8.0 itself, run `node scripts/set-version.ts 8.0.1` here instead, for the same reason as in step 1.) The script reads the root `package.json` `version` from `git show HEAD:package.json` (in this worktree, HEAD is `origin/main`), computes the next release version, and writes it to every workspace `package.json` via `scripts/set-version.ts`.

   Note: `bump-version` requires `node_modules` to resolve its dependencies (e.g. `pathe`). If the fresh worktree has no `node_modules`, run `pnpm install --frozen-lockfile --ignore-scripts` first.

   If this release changes a package's level, edit `levels.ts` and the other files [Changing a package's level](../../docs/oss/releasing.md#changing-a-packages-level) lists before running the bump, so that the versions it writes follow the new level. Lowering a level below GA is possible only here, at a new minor.

   Then confirm the version it wrote matches `$NEXT` from step 1. A mismatch means the helper in your original checkout has diverged from `origin/main` (step 1 ran the local copy); the worktree's value is authoritative — remove the worktree and branch, and restart from step 1 using the value the bump printed.

4. **Refresh the lockfile.** Workspace-internal dependencies in this repo are pinned as `workspace:<version>` (not `workspace:*`), so the bump changes their specifiers in `pnpm-lock.yaml`. Run:

   ```bash
   pnpm install --lockfile-only
   ```

   to update `pnpm-lock.yaml` in lockstep. Without this step, CI fails with `ERR_PNPM_OUTDATED_LOCKFILE` on the release PR.

5. **Sanity-check the diff.** Confirm:

   - Every modified file is a `package.json`, `pnpm-lock.yaml`, `skills/prisma-8/SKILL.md`, or one of the version-stamped `contract.json` / `contract.d.ts` artefacts named below. If step 3 changed a level, the files [Changing a package's level](../../docs/oss/releasing.md#changing-a-packages-level) lists are modified too. If the release saves samples of what it stores, the new folder `test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release/<version>/` is there too. Nothing else is modified.
   - The `package.json` diffs are exactly `version` field changes plus internal `workspace:<old> → workspace:<new>` specifier bumps (no other fields).
   - Each published package has the version `node scripts/print-release-plan.ts <version>` gives it. These differ by level, so the published packages do not all have the root version.
   - The `pnpm-lock.yaml` diff is exactly `specifier: workspace:<old> → workspace:<new>` lines (no resolution churn for external packages).
   - `skills/prisma-8/SKILL.md` changed only its `library_version` stamp (the bump script writes it).
   - The tracked `contract.json` / `contract.d.ts` artefacts that carry an extension pack's version stamp (today: `examples/supabase/src/` and the fixtures under `packages/3-extensions/supabase/test/fixtures/`) changed only that stamp. The bump script restamps them because the extension writes its own package version into every contract it emits; `fixtures:check` would otherwise diff them, and `check:upgrade-coverage` treats a stamp-only artefact change as part of the release sweep, so no upgrade-recipe entry is needed for it.

   **Save samples if this release stores something new.** Save when this command prints anything: `git diff --stat v<last release> -- test/integration/scripts/stored-samples 'packages/3-targets/*1-target/migrations/*'`. It shows the sample projects, which every pull request that stores something new extends, and the migrations of Prisma's own tables. Release 8.0 always saves them. To save them, run `pnpm build` and then `node test/integration/scripts/save-stored-samples.ts`. The [samples' README](../../test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release/README.md) says what they are for.

6. **Assemble and review upgrade guides before notes.** Resolve the previous **actual published stable/RC release ref** (`$PREV_TAG`) and the target version from step 3. Exclude dev/beta builds; an in-tree version that never shipped is not a release boundary. Use this same lower bound for the notes. Stable transition endpoints use `major.minor`; RC endpoints retain the full version.

   Follow the [canonical lifecycle](../../upgrade-instructions/README.md): read every pending fragment and any originals already archived for this current unmerged release; do not replay older archives. At cutover, include existing unshipped guidance and assets as input, preserving originals rather than dropping or duplicating them. Synthesize one `instructions.md` per audience at `skills/prisma-8/upgrading/<audience>/upgrades/<from>-to-<to>/`, resolving ordering and overlap. Copy required assets into `scripts/<fragment-name>/`, rewriting relative references so each audience is self-contained; point the fragment's `SCRIPT_PATHS` constant in `test/integration/test/upgrade-instructions/<fragment-name>/` at the published copies, and freeze or delete the tests and fixture generator there that call live framework code; and move unchanged originals to `upgrade-instructions/releases/<transition>/sources/<name>/<audience>/...` without overwriting another contribution. If a change in this release alters the storage hash of contracts a database already records, add the release to `UPGRADES_THAT_CHANGE_HASHES` in `packages/1-framework/3-tooling/cli/src/utils/signature-not-in-graph.ts`, as the lifecycle says.

   Produce both audience guides even when one or both are empty: use `changes: []` without no-op consumer prose. Review the guides and scripts against all source fragments and the release PR diff before drafting notes. Review owns omissions and synthesis correctness; there is no release-wide migration execution gate. Fragments are written one pull request at a time, so one can state a fact about the system that another fragment of the same release changes (for example, that the client is silent without `log`, or that a table keeps its name). Read each guide for such statements and correct them against the code on `main`. The same holds for a published script: when review changes what a script under `skills/` does, update the guide's description of it (what it reports, what it skips, when it exits 1) in the same change. A breaking change whose pull request recorded no fragment gets a guide entry too, recorded as a source as the lifecycle says. When a frozen script's tests compare it with the published surface, they read a snapshot such as `test/integration/test/upgrade-instructions/published-surface.<version>.json`, not the live `api.txt`, `api-breaks.json` and `package.json` files. Take that snapshot after the last merge of `main` into the release branch. If `main` is merged again later, check that `git diff <snapshot commit> HEAD -- 'packages/9-public/*/api.txt' 'packages/9-public/*/package.json' 'packages/9-public/*/api-breaks.json'` is empty, or take the snapshot again.

7. **Commit the release preparation.** Include every file from step 5 (`package.json` files, `pnpm-lock.yaml`, `skills/prisma-8/SKILL.md`, the restamped contract artefacts, the saved samples if step 5 added them, and the level change's files if step 3 made one), the reviewed guides/assets, the pending-to-archive moves, and any `UPGRADES_THAT_CHANGE_HASHES` entry from step 6:

   ```text
   chore(release): bump to <version>
   ```

   No body is required — the PR description will explain the bump in detail.

   Check the committed preparation with `pnpm check:upgrade-coverage --mode publish --prev "$PREV_TAG" --head HEAD`. `$PREV_TAG` must be the actual prior release, not merely the PR base. This checks committed trees, not uncommitted working files.

8. **Draft the release notes.** From inside this `release/<version>` worktree, run the [`draft-release-notes`](../draft-release-notes/SKILL.md) skill for `<version>`, using the previous published stable/RC ref resolved in step 6. It enumerates merged PRs, reads each one's kind of change, and writes `docs/releases/v<version>.md` plus the matching `CHANGELOG.md` entry as their own commit. Breaking-change links point to the reviewed, assembled consumer guides, never pending fragments or archives. Check each release-notes bullet against the guide entry it links: what the bullet tells the reader to do must be what that entry says, including its exceptions, and every breaking change the bullet names must have an entry it links. The notes ride in the bump PR diff for human review and the PR-mode `check:release-notes` gate.

9. **Recheck and push the branch** to `origin`. After committing the notes and any fixes, rerun `pnpm check:upgrade-coverage --mode publish --prev "$PREV_TAG" --head HEAD` against the candidate commit. If new fragments arrive before merge, incorporate them using pending inputs plus this release's archived originals, refresh and review the guides, update notes as needed, commit, and rerun the check. No pending fragments may remain. CI checks the effective merged release tree, including merge groups; publication independently checks the actual candidate commit before registry side effects, not just a stale branch snapshot. Ordinary dev builds allow pending work and do not assemble it.

10. **Open the PR** with `gh pr create`. Use the title:

    ```text
    chore(release): bump to <version>
    ```

    The body should:

    - State the previous and new version (`<previous> → <new>`).
    - Link to [`docs/oss/releasing.md`](../../docs/oss/releasing.md) for context.
    - Point reviewers at the committed `docs/releases/v<version>.md` (authored by the `draft-release-notes` skill in step 8) as the human-review surface for the release's user-facing changes.
    - List every judgment the `draft-release-notes` skill made about kinds: each merged PR or commit whose kind it chose because the description had no `## Kind of change` section, whose ticked kinds it changed, or whose **Rejects input that an earlier release accepted** box it added, each with what it decided and why. The skill keeps this list. Write "None" when there are none.
    - Include a `## Kind of change` section, copied from the [pull request template](../../.github/PULL_REQUEST_TEMPLATE.md), that ticks the kinds of what this PR's own diff changes. The changes the release ships are listed by kind in the notes, not here. Usually that is **No change to behaviour**. If step 3 changed a package's maturity level, which the notes must also list, tick the kind that fits that change instead, using the definitions in the template. The `Kind of change stated` check fails the PR without a ticked kind.
    - Include the table `node scripts/print-release-plan.ts <version>` prints: each package's level, version and npm tag.
    - Note that **merging this PR ships the release**: the resulting push to `main` carries the bumped root `version`, the `Publish to npm` workflow detects the change and publishes each package at the version in that table, under `next` where the table says `latest`, and a matching GitHub Release `v<version>` is created automatically.

11. **Update the docs site.** The public docs live in [prisma/web](https://github.com/prisma/web) (`apps/docs/content/docs/`), and every release changes what they should say. Prepare that PR now, from the same release notes, so it is ready when the release is published:

    1. Clone `prisma/web` into a gitignored path inside the release worktree (`wip/web`) and branch from `main` as `docs/orm8-<version>`. Run `pnpm install --frozen-lockfile` there; the linters below need it.
    2. Move the version numbers first. `(index)/prisma-orm/release-status.mdx` carries a version table and a `Versions were checked on <date>` line; `guides/upgrade-prisma-orm/postgresql.mdx` and `mongodb.mdx` each name the `@prisma/orm-*` version they target. Grep the tree for the previous version string to catch any page added since.
    3. Walk `docs/releases/v<version>.md` entry by entry and find every page that states the old behaviour. Breaking changes and renames usually live in code samples and tables across many pages (grep for the old identifier, excluding the `v6/` and `v7/` trees, which document older versions and must not change). New CLI flags go in the command's page under `cli/`. New client or type surface goes in the matching page under `orm/reference/`, with a short section, and in `orm/coming-from-prisma-orm-7.mdx` if the feature replaces a Prisma ORM 7 one. A fix that removes a workaround means finding the guide that taught the workaround; the migration guides under `guides/upgrade-prisma-orm/` and the pages under `orm/migrations/` are the usual places.
    4. Follow `apps/docs/AGENTS.md` for page kinds and placement, and write in plain English. From `apps/docs`, run `pnpm lint:links`, `pnpm lint:spellcheck`, and `pnpm lint:code`.
    5. Commit as `docs(docs): update the Prisma ORM 8 pages for <version>` and open the PR against `main` with `gh pr create -R prisma/web`. The body lists each release-notes entry and the pages that now reflect it, names anything from the notes that has no page to land on, and says that the PR must merge only after the ORM release is promoted to `latest`, because until then the site would describe a version that a bare install does not get. Link the two PRs to each other.

12. **Stop and report** both PR URLs **and the worktree path** to the maintainer. The maintainer can `git worktree remove ../release-<version>` after the PRs merge. Do not merge either PR yourself; the release PR merge is a human gate where someone confirms the release notes are acceptable, and the docs PR waits for the promotion to `latest`. (Merging the release PR triggers the publish under `next`; moving `latest` is the separate promotion to `latest`.)

    If the maintainer asks you to merge, the order is: release PR first, wait for the `Publish to npm` run on `main` to succeed and for `pnpm view @prisma/orm-postgres dist-tags.next` to report `<version>`. The maintainer then promotes the release to `latest` once Composer and the `prisma` CLI are out ([Promoting a release to `latest`](../../docs/oss/releasing.md#promoting-a-release-to-latest)); it is a run of `Publish to npm` with `promote-version` set that a maintainer approves, so leave it to them. Once `dist-tags.latest` reports `<version>`, merge the docs PR and confirm its Vercel `docs` deployment succeeds. On `prisma/orm` the merge queue refuses a PR with any unresolved review thread, even with green checks; CodeRabbit routinely flags the tag-pinned recipe links in the notes as dead, which is expected (the tag is created by the publish), so answer and resolve that thread rather than change the links.

## Idempotency

`pnpm bump-version` reads the root version from `git show HEAD:package.json`: repeating it before committing produces the same target, but running it after the bump commit would advance again. Do not stack bumps.

If the release branch/worktree already exists, inspect its Git status and diff before resuming instead of recreating it or blindly bumping again. For interrupted assembly, inspect pending fragments, this unmerged release's archived originals, and the current output guides. Resume from those ordinary working-copy inputs; do not replay older archives or add an assembly command, staging protocol, ledger, hashes, or historical deletion scan. See the [lifecycle](../../upgrade-instructions/README.md).

## Out of scope

- **Merging the PRs.** The skill stops at "PRs opened" so a human can confirm the release notes. Merging the release PR is what triggers the actual publish, but it remains a human gate by design; the docs PR follows once the release is promoted to `latest`.
- **Patch releases.** There are none. A fix ships in the next release, which this skill cuts.
- **Beta tags.** The `beta` dist-tag is hand-cut via a manual `workflow_dispatch` of `Publish to npm`; this skill always advances to the next release version.
