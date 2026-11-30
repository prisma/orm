# Handover: lead of stream 7 (GA compatibility) of the Prisma 8 GA plan

From thucydides-56, 2026-11-30. Read this whole file, then the three planning documents it names, before doing anything.

## What this work is

Prisma 8 (the prisma/orm repository) is close to GA. Release 8.0 will be published as `8.0.1`; today it ships as release candidates `8.0.0-rc.N` (the last published is `8.0.0-rc.25`). The GA plan splits the work into streams. Stream 7, "Compatibility policy", is ours: from 8.0, an application upgrades to any later 8.x release with no change to its code, its generated files or its database, for everything that is GA. Maturity levels (GA, Release Candidate, Preview, Early Access) show in version suffixes such as `-ea.0` and in name prefixes `rc_`, `preview_`, `ea_`.

The lead's job is coordination, not building:

- Keep three documents true as pull requests merge: the GA plan, the stream plan and the 8.0 rollout checklist.
- Act on requests from the sessions doing the work: record what they ask, assign owners, and answer their questions. You decide routine calls, such as who owns a new piece of work. Will was explicit: "why the fuck does this wait on me? you're the coordinator".
- Do not relay the sessions' reports to Will. He reads them himself: "don't proxy messages from your subsessions, that's not helpful". When a session finishes a turn and there is nothing for him to do, reply "Nothing for you here." Report status only when he asks, and then name the session for each line.
- Bring Will only design questions, or changes that reach people outside the stream.

## The three documents

All are in prisma/orm. Edit them in their own worktrees, with a detached HEAD, and fetch and fast-forward before every edit, because other sessions push to them too:

```bash
git fetch -q origin planning/prisma-8-ga && git merge -q --ff-only origin/planning/prisma-8-ga
```

Then commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, and end the message with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push through the `bot` remote:

```bash
git push -q bot HEAD:planning/prisma-8-ga
```

Make a fresh worktree for each branch, under the gitignored `wip/` folder of your own worktree.

1. **The GA plan:** `planning/plan.md` on branch `planning/prisma-8-ga`. Stream 7 is our table, near line 155; stream 6 ("Work found along the way") has rows we touch: row 10 (capabilities by database version), row 18 (extension schema) and row 19 (moved into stream 7 project 3). The "How far from GA" table at the top and each stream's "GA readiness" line hold counts: recount them whenever a Must project changes state. Read the counts from the file before you edit them, because other streams' sessions change the totals row.
2. **The 8.0 rollout checklist:** `planning/rollout-8.0.md`, same branch. Part 0 is "Before the next release candidate ships", part 1 "Before 8.0 is cut" (items 1 to 24), part 2 the day of the cut, and part 3 after it.
3. **The stream plan:** `projects/ga-compatibility/plan.md` on branch `ga-compatibility`, with `spec.md` (the policy) and `maturity-levels.md` beside it. Its "Status" table is the one Will reads. He asked for it in this form: the GA plan's progress symbols (✅ done · 🟡 code done, waiting on review · 🔄 in progress · ⏳ not started · ❓ needs Will), a different one-line status on every row, a GA column, and a column for whether the project waits for the next ORM release. Keep every project in it, 2 to 13 (there is no project 1).

## Where each project stands (2026-11-30, about 07:30 UTC)

| # | Project | GA | State | Session |
| --- | --- | --- | --- | --- |
| 2 | Later releases read earlier releases' files and records | Must | ✅ Done. Closed out in prisma/orm#31277; gaps filed as TML-4000 to TML-4012 | alexvanhalen-55, archived |
| 3 | Reduce what GA packages export | Must | 🔄 3/5. prisma/orm#31276 (platform packages stop publishing 58 paths) merged 2026-11-30. Left: step 5, the level of `SqlRuntimeBase`'s prepared-statement members (rollout item 14), and step 6 of `projects/reduce-exported-apis/plan.md`: packages import each other by published names, and only a facade re-exports another package's names. It starts with a trial on one package | gilderoy-93, `local_89f96684-7405-4acd-8fc2-1d824d3e8c73` |
| 4 | API check in CI | Must | ✅ Done. "API compatibility" and "API changes named" are required checks on `main` | none |
| 5 | Additions never break user code | Must | 🔄 2/5. prisma/orm#31257 (sets of values in the framework) and #31259 (name clashes: `fragment` moves from `db.orm` to `db`) are drafts. #31257 conflicts with `main`. #31259 has an open question for Will. Then the sets on unexported types (rollout item 23). The session handed over on branch `handover-niamh-86` | niamh-86, `local_07c3442e-38d1-4c8f-841c-0e28fd633879` |
| 6 | Versions, levels, dependencies | Must | 🔄 7/8. Left: create-prisma lists the platform packages (TML-3956), which needs a published release containing prisma/orm#31204 | keithrichards-58, `local_10e5da53-a718-4aaa-a681-7bd1dfa397d0` |
| 7 | Prisma's own tables | Must | ✅ Done. prisma/orm#31234 merged 2026-11-30, carrying #31242. Rollout items 4, 5 and 24 remain. laozi-26 also works on stream 6 row 18, the extension schema | laozi-26, `local_0cf12abc-d45b-4c39-af99-724af76fe9b7` |
| 8 | Promised behaviour in reference docs | Later | ⏳ | none |
| 9 | Classify behaviour changes in release notes | Aim | ⏳ | none |
| 10 | Deterministic upgrade tool | Later | ⏳. Its plan section has notes on the advice the tool must replace in the errors for old files | none |
| 11 | Supported Node.js, TypeScript and database versions | Later | ⏳ | none |
| 12 | Published policy | Must | 🔄. The shared policy is live at prisma.io /docs/versioning-and-support (prisma/web#8959, #8962); prisma/orm#31267 points `docs/oss/versioning.md` at it. The extension-badges branch in prisma/web waits for 8.0 (rollout item 21). The session handed over; its brief is in the shared notes folder | horace-65, `local_2494819d-8575-4aec-ae33-728bc832e272` |
| 13 | The `prisma` tool's interface | Must | 🔄. Design for running the project's own toolchain, in prisma/prisma-cli, branch `claude/project-toolchain` (spec, deferred list and a handover brief). Nothing built | cli-work, `local_4fb41d33-1297-4d1a-a6c8-b3c52975287c` |

Outside the stream: heathcliff-78 (`local_fcc50a75-cbf5-486c-89f7-314bcc86db8a`) owns stream 6 row 10. The capabilities rename, prisma/orm#31263, merged 2026-11-30. Its documentation clean-up, prisma/orm#31269, is a draft again while `main` is merged in (prisma/orm#31297 renamed the contract "marker" to the contract "signature" everywhere, in flags, error codes, JSON fields and docs). Once merged it returns for Will's review: it corrects the capability docs, deletes three decision records whose designs the code does not have, and rewrites four others.

Sessions that wrote a handover brief, and where it is: gilderoy-93 on branch `handover/reduce-exported-apis-gilderoy-93` (`projects/reduce-exported-apis/handover.md`); keithrichards-58 on `handover-maturity-versions-keithrichards-58` (`projects/maturity-versions-and-dependencies/handover.md`); niamh-86 on `handover-niamh-86`; cli-work on `claude/project-toolchain` in prisma/prisma-cli; horace-65 in the shared notes folder.

Check every state above live before you rely on it. Sessions move fast, and several have been handed over or archived. `mcp__ccd_session_mgmt__list_sessions` lists live sessions. The ids above belong to the old sessions: a handed-over session's successor has a new id, which only Will or that session's brief can tell you.

## The next release candidate

It is the first release to contain all of these:

- the stored-files work (#31198, #31200, #31203, #31277);
- the capabilities rename (#31263);
- Prisma's own tables (#31234).

They had to ship together so release-candidate users rewrite their files and sign their databases only once. All of them have merged, so nothing in this stream blocks the release any more.

Once it is published, rollout item 0.1 is yours. Upgrade a project made with `8.0.0-rc.25` by following the release's upgrade instructions in order, on PostgreSQL and MongoDB:

1. `stored-files-format-version`: run its script.
2. `contract-hash-inputs`: run its script, then `prisma contract emit` and `prisma db sign`.

Then check that all of these hold:

- `prisma migration status`, `prisma db verify` and `prisma db migrate` succeed and report the database up to date.
- Every `contract.json`, snapshot, `migration.json` and ref file has `"formatVersion": 1`.
- Running both scripts again changes nothing.
- The application's queries run.
- A `contract.json` with `"formatVersion": 2` makes `prisma db verify` refuse it, saying a newer release wrote it.

Give the check to an Opus subagent. Under the shared lock (below), it runs only what the check needs, not whole builds or suites.

## Decisions to know, with their reasons

- **PostgreSQL schema name.** Prisma's own tables live in the schema `prisma`, not `_prisma`. Other databases use `prisma_signatures`, `prisma_config` and `prisma_ledger`. Reason: one spelling across databases, and no "private" mark on tables users read. Studio 0.37.0 is the first version that reads the new names.
- **Name rule (project 5).** Names we choose and names a user or an extension chose live on separate objects, so ours cannot hide theirs. An extension's aggregate operation that is named like a collection method we add after 8.0 wins.
- **`init`.** `init` no longer adds `@prisma/cli-engine` to a project (#31253). Config is imported from `prisma/config`.
- **ParadeDB.** It is no longer published (#31254).
- **Required checks.** Both API checks are required on `main`. The bot has maintain access, not admin, so it cannot change rulesets; Will does that.
- **Squash at 8.0.** The release candidates' migrations of Prisma's own tables are squashed. 8.0 still accepts each old migration's hash and runs the first migration again (GA plan stream 7 row 7; rollout item 4).

## How to behave

These come from Will's standing guidance. It is in `/Users/Shared/claude-shared/CLAUDE.md`; read it.

- Write in plain English, briefly. Never cite a decision record or rule by its number to Will. Never say "rulings", "load-bearing" or "gate". Never write Will's words into repository files.
- No question boxes and no suggestion cards. Never use `/tmp`; use the gitignored `wip/` folder.
- Run builds, installs, type checks and tests under the shared lock: `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. Never run a whole test suite or a whole-repository build locally; CI does that.
- Never change `packages/1-framework` without raising it with Will.
- A shell command containing the word for the other package manager is rejected by a hook. Write such files with the Write tool.
- Push only through the `bot` remote.
- Stay inside your own worktree. You may read other sessions' transcripts.
- When you brief a session, say the design is our best effort and open to challenge on evidence, and pass on the shared-lock rule.
- Reviewers run on Opus at high effort, and implementers on Opus at medium. Name the model on every dispatch.

## Context to read

- This session's transcript: `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-jagger-60-adoption-b21839/c6d64c3e-a1fe-4bb9-9073-4d5e1282d378.jsonl`. It is long. Start from the end, and search it for Will's messages.
- Before this session, jagger-60 led the stream. Its transcripts were extracted into this worktree's `wip/jagger/` folder, which is local and not pushed: `/Users/will/Projects/prisma/orm/.claude/worktrees/jagger-60-adoption-b21839/wip/jagger/`.
- The policy: `projects/ga-compatibility/spec.md` and `maturity-levels.md` on branch `ga-compatibility`.
