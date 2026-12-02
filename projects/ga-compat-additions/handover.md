# Handover: ga-compat-additions (later 8.x releases never break user code by adding something)

From beethoven-22, 2026-12-02. This file lives only on branch `handover-beethoven-22`. Do not merge that branch.

## Read these first

- This session's transcript (full context, including every design discussion with Will): `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-prisma-8-ga-compat-b012f3/229c6cb1-df24-4d12-b332-677fafd55bec.jsonl`. It is long; search it rather than reading it whole. The first part was summarized; the summary near the start lists every message from Will.
- The session before mine (niamh-86, under macOS user `will`): `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-ga-compat-additions-d0192a/b3275d67-7542-45aa-8809-9b26ba4afbc2.jsonl`.
- The project's spec and plan: `projects/ga-compat-additions/spec.md` and `plan.md`. The plan on branch `ga-compat-operations-by-codec` (pull request prisma/orm#31320) is the newest; on main it lacks slice 3b's details until #31320 merges.
- The stream plan: `projects/ga-compatibility/plan.md` on branch `ga-compatibility`, project 5.
- ADR 341 (a set of values that may grow is open, and its type says so), ADR 342 (a name we add never hides or breaks a name a user or an extension chose), ADR 214, ADR 224, `docs/Public API Compatibility.md`.

## What the project is for

From 8.0.0 we promise that an application upgrades to any later 8.x release with no code changes. This project makes sure that adding something in a later 8.x release cannot break user code. Adding a value to a set a user switches over, adding a name that clashes with a user's or an extension's name, removing an error code, or adding a required member to an interface users implement could all break that promise. The project is one of several in the GA compatibility stream; the stream's coordinator is the session **khan-87: ga-compat coordinator** (`local_b2fe1b5d-9100-4799-8ab2-e6a4f369ada5`). khan-87 owns release timing and the 8.0 release-day edits.

## Where it stands

Every slice is built. All but one have merged:

- Open and closed sets: #31246, #31257, #31293, #31304 merged. Open sets are written with the helper `NonExhaustive<U, K, Shared>` from `@internal/utils/types` (published as `@prisma/orm-framework/utils/types`). For a union of strings it adds `string & {}`. For a union of objects it adds a member whose discriminant is `FutureCase`, a one-member ambient string enum. Every facade and extension entry re-exports both types (`entryTypeReexports` in `packages/0-shared/publish-surface/src/shells.ts`). `pnpm api:sets` refuses a catch-all written by hand. Will agreed this helper's design with us in this session; it replaced an inline `'%future added value'` member he found unacceptable in a real product.
- Error codes do not disappear: #31245 merged.
- The name rule (`fragment` moved to the facade client, reserved collection member names): #31259 merged.
- Interfaces users implement: done inside #31246, no list needed.
- **Query operations keyed by name and codec: prisma/orm#31320, branch `ga-compat-operations-by-codec`, head a33d494ba6 (main merged in on 2026-12-02). Approved by Will, every review thread resolved, `/drive-code-review` and manual QA done, description rewritten after two fresh-reader reviews. It is ON HOLD and out of the merge queue.**

### The hold on #31320

khan-87 asked us to hold #31320, with auto-merge off, until khan-87 says ORM 8.0.0-rc.26 is published. The release coordinator (blackwell-57) is testing the ORM, Composer and the CLI together against one main commit; a code change landing after that test would ship untested in rc.26. Docs-only and test-only changes may still land. I took the pull request out of the queue and told khan-87. Will was told.

When khan-87 says rc.26 is published:

1. Merge `origin/main` into the branch (fetch, `git merge FETCH_HEAD`; never rebase or force-push). If `packages/9-public/@prisma/orm-family-sql/api-breaks.json` conflicts, as it did last time: keep main's record text, append this branch's sentence "Its types also changed when query operations became keyed by name and codec (ADR 342)." where the branch had it, then run `pnpm build`, `pnpm api:update` and `pnpm api:compat --only @prisma/orm-family-sql`, and copy the fingerprints it prints into the records, keeping their reasons. Run main's newly added test files that touch the same code, plus `api:sets` and `check:upgrade-coverage`.
2. Push to the `bot` remote, turn on auto-merge (`mcp__ccd_pr__set_auto_merge`, squash), and start a background waiter. The repository uses a merge queue: `gh pr view`'s `autoMergeRequest` goes null once the pull request is queued, so check `isInMergeQueue` through GraphQL, not `autoMergeRequest`. Will's approval stands after a push.

## What is left after #31320 merges

- **Close-out of the project**, following `/drive-process` (load the repository's `drive/` overlays, then the close-out procedure): a retrospective, evidence for the definition of done, and a reply on every slice pull request's threads. khan-87 updates the stream spec's section 5.1.
- **`ControlPolicy`**, still undecided. ADR 341 lists it as a closed set because ADR 224 fixes its four values. Two reviews pointed out that only our own verifier and planner switch over it, and ADR 224 calls a fifth value "a deliberate framework-level change", not a major-version change. My recommendation: open it before 8.0, since a set that grows after 8.0 without a catch-all member breaks a user's exhaustive `switch`. This touches the framework domain and ADR 224, so it goes to Will first, as one question with that recommendation.
- **TML-4026**: the declaration-emit gap for `RuntimeMode`, filed in this session.

## How to work here

- Execution mode: settle the design with Will, then build without interrupting him. Implementers run on Opus at medium effort, reviewers on Opus at high effort. Run `/drive-code-review` (both passes, no walkthrough) on the final commit of every pull request. Have a fresh reader review every pull request title and description (`write-pr-description` skill). Keep a pull request a draft only while you know of a change you still mean to push.
- Commands: run every build, install, type check, multi-package lint or test as `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- <command>`. Run only the test files you touch; CI runs the suites. Hooks refuse bare `vitest`, `biome` and `tsc`, and any command whose text contains "npm" (even inside a file name, such as ADR 242's); use `pnpm test <file>` in the package, or `git add -u -- <dir>`.
- `gh pr edit` fails with a token scope error; edit a description with `gh api -X PATCH repos/prisma/orm/pulls/<n> --input <json file>`.
- Commit with `mise exec -- git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, push with `git push bot <branch>`, no attribution lines. Working files go in `wip/`, never `/tmp`.
- zsh does not split `$VAR` into words: write commands out in full.
- Pull request titles here are plain sentences saying what a user gains, not conventional-commit prefixes.
