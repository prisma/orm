# Handover: lead of stream 7 (GA compatibility) of the Prisma 8 GA plan

From khan-87, 2026-12-02. It replaces `handover-thucydides-56.md`, which is still worth reading for the background it gives. Read this whole file, then the three planning documents it names, before you do anything.

## What this work is

Prisma 8 (the prisma/orm repository) is close to GA. Release 8.0 will be published as `8.0.1`. Until then it ships as release candidates `8.0.0-rc.N`. The last published is `8.0.0-rc.25`, and `8.0.0-rc.26` is being released now.

The GA plan splits the work into streams. Stream 7, "Compatibility policy", is ours. Its goal: from 8.0, an application upgrades to any later 8.x release with no change to its code, its generated files or its database, for everything that is GA. Maturity levels (GA, Release Candidate, Preview, Early Access) show in version suffixes such as `-ea.0` and in the name prefixes `rc_`, `preview_` and `ea_`.

The lead coordinates and does not build:

- Keep three documents true as pull requests merge: the GA plan, the stream plan and the 8.0 rollout checklist.
- Act on requests from the sessions doing the work. Decide routine calls yourself, such as who owns a new piece of work or whether something blocks a release.
- Before each message to a session, ask what that session will do with it. Give it the fact its work needs, not the reasoning or schedule behind it. Check that no other session already owns a problem before you assign it. Release timing and order belong in the rollout checklist, which you hold.
- **Say nothing to Will about other sessions.** When a session's message needs nothing from him, act on it and reply only "Nothing for you here." Speak about another session only when he asks, or when something needs his decision or action (a review, an approval, a design question). His words, 2026-12-01: "SHUT THE FUCK UP ABOUT OTHER SESSIONS".
- Breaking changes between release candidates are fine. The rollout plan handles them. When a release candidate is about to be cut, the only question is whether a pending change must be in it. The answer is yes only for a change to stored state, such as contract.json or Prisma's tables, that no release has shipped yet. Ask the sessions that question and nothing broader.

## The three documents

All three are in prisma/orm. Make a worktree for each branch under the gitignored `wip/` folder of your own worktree, with a detached HEAD. Fetch and fast-forward before every edit, because other leads push to the same branches:

```bash
git -C wip/planning fetch -q origin planning/prisma-8-ga && git -C wip/planning merge -q --ff-only FETCH_HEAD
```

Commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`. Add no Co-Authored-By or other attribution line: the earlier handover said to, and that no longer holds. Push through the `bot` remote with `git push -q bot HEAD:planning/prisma-8-ga`. If the push is rejected with "cannot lock ref", fetch, run `git merge --no-edit FETCH_HEAD`, and push again. Afterwards, check that HEAD equals the origin branch.

1. **The GA plan** is `planning/plan.md` on branch `planning/prisma-8-ga`. Stream 7 is the table under "## Stream 7: Compatibility policy". When a Must project changes state, recount the "How far from GA" table at the top and the stream's "GA readiness" line. Read the counts from the file first, because other streams change the totals.
2. **The 8.0 rollout checklist** is `planning/rollout-8.0.md` on the same branch. Part 0 covers what must happen before the next release candidate. Part 1 is before 8.0 is cut, part 2 is the day of the cut, and part 3 is after it.
3. **The stream plan** is `projects/ga-compatibility/plan.md` on branch `ga-compatibility`. Beside it are `spec.md` (the policy) and `maturity-levels.md`. Will reads its "Status" table. It uses the GA plan's progress symbols (✅ done · 🟡 code done, waiting on review · 🔄 in progress · ⏳ not started · ❓ needs Will), gives each row its own one-line status, and has a GA column and a column for whether the project waits for the next ORM release. It lists projects 2 to 13; there is no project 1.

At handover, both branches are pushed: `planning/prisma-8-ga` at 914f875e2a, before this file's commit, and `ga-compatibility` at 9bef8ad439.

## Right now: the rc.26 release

blackwell-57 (`local_c232e1ed-6196-4b81-9c22-7628f4e6f158`) coordinates one release across the ORM, Composer, the CLI engine and the CLI. odin-65 (`local_95ce6de8-20b1-4e8d-8414-874ee29f9003`) does the ORM side. The ORM release pull request is prisma/orm#31327, which was open at handover. Will said it would take a few hours.

- **What I told odin-65:** nothing in stream 7 must land first. The capability key-list change it waited for, prisma/orm#31316, merged 2026-12-01. The upgrade skill's wording fix does not block the release.
- **Held at blackwell-57's request:** no package-code change may merge to ORM main until rc.26 is published. Two of our pull requests are held:
  - prisma/orm#31320 (beethoven-22): query operations kept by name and codec. It is approved, with auto-merge off.
  - prisma/orm#31321 (nyx-66): MySQL and MariaDB move to the new Prisma tables. It waits for Will's review. nyx-66 had made it a draft, and I asked it to mark it ready again: the hold is on merging, not on review.
  - Both sessions wait for you to tell them rc.26 is published. blackwell-57 said it will tell you.
- **The docs:** odin-65's rc.26 docs branch in prisma/web (`docs/orm8-8.0.0-rc.26`) shares 37 pages with prisma/web#8969, which is ours. We agreed it merges first. #8969 then merges main and keeps the rc.26 content. This is recorded in rollout item 26.
- **Release watches:** two background commands waited for a new ORM release (after rc.25) and a new CLI release (after rc.36). Both were stopped at handover. Start them again in your session:

```bash
while true; do out=$(gh release list -R prisma/orm -L 1 --json tagName --jq '.[0].tagName') || { echo "gh failed"; exit 2; }; if [ "$out" != "v8.0.0-rc.25" ]; then echo "new release: $out"; exit 0; fi; sleep 600; done
```

```bash
while true; do out=$(gh release list -R prisma/prisma-cli -L 1 --json tagName --jq '.[0].tagName') || { echo "gh failed"; exit 2; }; if [ "$out" != "v8.0.0-rc.36" ]; then echo "new CLI release: $out"; exit 0; fi; sleep 900; done
```

### When ORM rc.26 is published

1. **Rollout item 0.1 is yours.** Give the check to an Opus subagent at high effort, under the shared lock (see "How to behave" below). It upgrades a project made with `8.0.0-rc.25` by following the release's upgrade instructions in order, on PostgreSQL and on MongoDB:
   1. `stored-files-format-version`: run its script.
   2. `contract-hash-inputs`: run its script, then `prisma contract emit` and `prisma db sign`. This script also converts `requiredCapabilities` from the old grouped form, `{ "db": { "returning": true } }`, to a sorted list such as `["conn.interactiveTransactions", "db.returning"]`.

   Then it checks all of these:
   - `prisma migration status`, `prisma db verify` and `prisma db migrate` succeed and report the database up to date.
   - Every `contract.json`, snapshot, `migration.json` and ref file has `"formatVersion": 1`.
   - Running both scripts again changes nothing.
   - The application's queries run.
   - A `contract.json` with `"formatVersion": 2` makes `prisma db verify` refuse it, saying a newer release wrote it.

   Record the result in the item.
2. **Release the holds:** tell beethoven-22 and nyx-66 they may merge.
3. **Unblock the sessions waiting on this release** (Will, 2026-12-02: "once it's out, we can unblock our projects"):
   - romeo-32 (`local_35168285-962d-4ea0-8255-2f4a5ce50c98`) can finish moving ParadeDB out of the repository. Its repository follows ORM development builds.
   - Stream 7 project 6's last part, create-prisma listing the platform packages (TML-3956), needs a published release that contains prisma/orm#31204. No session owns it, so start one.
   - Rollout item 25: Composer and the CLI take on the rename of "marker" to "signature" when they move to the new ORM release. Check with blackwell-57 whether the coordinated release already did this. Also search Studio for the old names.

### When the next CLI release (after rc.36) is published

- anastasia-63 (`local_56bffac4-853d-486c-a3a9-03614c9b9629`, in prisma/prisma-cli) checks a published `prisma` in a real project. Its policy-page change in prisma/web (branch `anastasia-63/policy-cli-second-copy`, TML-4025) then goes to review.
- loggins-98 (`local_96794e02-0297-4816-853f-4a231a79fc57`, database change policies) is also waiting for that CLI release.

## Where each project stands (2026-12-02)

| # | Project | GA | State | Session |
| --- | --- | --- | --- | --- |
| 2 | Later releases read earlier releases' files and records | Must | ✅ Done. Gaps filed as TML-4000 to TML-4012. Rollout item 0.1 remains | none |
| 3 | Reduce what GA packages export | Must | 🔄 3/5. Left: the level of `SqlRuntimeBase`'s prepared-statement members (rollout item 14), then step 6 of `projects/reduce-exported-apis/plan.md`: packages import each other by published names, and only a facade re-exports another package's names. It starts with a trial on one package. About 93 re-exported names go. Handover on branch `handover/reduce-exported-apis-gilderoy-93` | none since gilderoy-93 |
| 4 | API check in CI | Must | ✅ Done | none |
| 5 | Additions never break user code | Must | 🔄 6/7. Merged: #31245, #31246, #31257, #31293, #31259 (`db.orm.fragment` became `db.fragment`) and #31304 (open sets told apart by another property, with `NonExhaustive<…>`). Left: prisma/orm#31320 (held for rc.26), and whether `ControlPolicy` stays a closed set (waits on Will) | beethoven-22, `local_2fe36dcc-15d7-45d6-8fe5-b71e15f9c7cd` |
| 6 | Versions, levels, dependencies | Must | 🔄 7/8. Left: TML-3956 after rc.26. Handover on branch `handover-maturity-versions-keithrichards-58` | none |
| 7 | Prisma's own tables | Must | ✅ Done for GA. Follow-up #31312 merged. Early Access targets: SQLite merged (#31317), MySQL and MariaDB are #31321 (held), MongoDB is left. Open with Will: where an extension pack installs its database extension. Rollout items 4, 5, 24 and 25 remain | nyx-66, `local_9f0fddb8-e423-48b1-a908-637b48d3d14e` |
| 8 to 11 | Reference docs, release-note classes, upgrade tool, supported versions | Later or Aim | ⏳ | none |
| 12 | Published policy | Must | 🔄. The policy is live at prisma.io/docs/versioning-and-support. Left: prisma/web#8969 on the day 8.0 is published (it is yours: approved, a draft, head 886f859f0, with six release-day steps in rollout item 26), TML-4025 (anastasia-63), and TML-4018 (CI tests the minimum versions of MongoDB, Bun and Deno, before MongoDB is GA) | khan-87, now you |
| 13 | The `prisma` tool's interface | Must | 🔄. prisma/prisma-cli#417 merged: `prisma` stops with `CLI.SECOND_PACKAGE_COPY` when it and the project hold separate copies of our packages. It is not in a CLI release yet. The upgrade skill's wording fix stays on branch `anastasia-63/upgrade-skill-check-unreleased` and goes into the next ORM pull request in that area. Then: every command's flags, exit codes and output (survey of 91 commands done) | anastasia-63 |

Other sessions you will hear from:

- mozart-39 (`local_8010c2d4-a5bb-4e81-8c6d-4a41c0050c86`): capabilities by database version, GA plan stream 6 row 10. Its #31316 merged. prisma/orm#31269 (deleting capability decision records the code does not follow) is a draft with changes requested.
- hypnos-20 (`local_a7d42c24-becb-41f1-b1ae-18421604f057`): index sort order, which waits on Will.
- actaeon-80 (`local_1c5d1ac2-f354-499c-b0f4-0b26c273f390`): the GA docs stream in prisma/web.
- neville-41 (`local_563b0121-4094-4ad7-a3e8-6f0659914f79`): the overall Prisma 8 GA coordinator.
- heron-69 merged #31314: data type parameters are checked through Standard Schema.

Check every state above live before you rely on it. `mcp__ccd_session_mgmt__list_sessions` lists live sessions. Message a session with SendMessage, setting `to` to its `local_…` id.

## Questions open with Will

Raise each only if he asks, or when its answer blocks work. Each comes with my recommendation.

- **Which CLI commands the compatibility policy covers.** I recommend the ORM's commands and `prisma/config` only. The answer also settles the sentence "The CLI's own commands do not have maturity levels yet" in prisma/web#8969.
- **Whether `prisma` depends on the ORM packages by a `^8.0.0` range instead of exact versions.** If yes: test pnpm, npm and Yarn on a minimal project under the lock, then hand the change to the CLI session.
- `ControlPolicy` open or closed (beethoven-22), index sort order (hypnos-20) and the extension pack's install location (nyx-66) belong to those sessions.

## Facts that matter for releases

- The release order is the ORM, then the CLI, then Composer. The CLI pins the ORM at an exact version. The CLI's publish run fails until its ORM dependency contains the three `migration ref policy` commands.
- Composer's `@internal/prisma-cloud` pins `@prisma/orm-postgres` and `@prisma/orm-toolchain` at an exact release candidate. Its `orm-migrate.ts` reads `markerHash`, which the "marker" to "signature" rename changes. Copies of those files are in my worktree's `wip/composer-check/`, which is local and not pushed.
- Studio before 0.37.0 reads the old table names. Console is not on 0.37.0 (rollout item 5).
- Against an rc.25 database, a new release's runtime logs `CONTRACT.PRISMA_SPACE_BEHIND` and keeps working. Control commands stop with `errorPrismaTablesFromEarlierRelease`. Commands that change the database move the tables from `prisma_contract` to `prisma`.

## How to behave

Will's standing guidance is in `/Users/Shared/claude-shared/CLAUDE.md`, and this repository's is in `AGENTS.md`. Read both.

- Write to Will in plain English, briefly. Never cite a decision record or rule by its number. Never use "ruling", "load-bearing", "smoking gun", "belt and suspenders" or "gate". Never write Will's words into repository files.
- Use no question boxes and no suggestion cards. Never use `/tmp`; use the gitignored `wip/` folder.
- Run builds, installs, type checks and tests under the shared lock: `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. Never run a whole test suite or a whole-repository build locally. Put this rule, with its reason, in every brief.
- Never change `packages/1-framework` without raising it with Will.
- A shell command that contains the word for the default Node package manager is rejected by a hook, even inside a string. Write "the registry" instead, or write the file with the Write tool.
- Push only through the `bot` remote. Never rewrite history: merge, don't rebase.
- Stay inside your own worktree. You may read other sessions' transcripts.
- When you brief a session, say the design is our best effort and open to challenge on evidence.
- Reviewers run on Opus at high effort, and implementers on Opus at medium. Name the model and effort on every dispatch.

## Context to read

- This session's transcript: `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-thucydides-continuation-a1c916/d9b8fd96-b2f1-4a11-b75b-9b14ef50dfd2.jsonl`. It is long. Start from the end, and search it for Will's messages.
- The previous lead's transcript (thucydides-56): `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-jagger-60-adoption-b21839/c6d64c3e-a1fe-4bb9-9073-4d5e1282d378.jsonl`.
- The previous handover: `planning/handover-thucydides-56.md` on this branch.
- The policy: `projects/ga-compatibility/spec.md` and `maturity-levels.md` on branch `ga-compatibility`.
