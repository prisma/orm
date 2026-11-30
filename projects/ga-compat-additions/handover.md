# Handover: project 5 of the Prisma 8 GA compatibility stream ("additions never break user code")

Written 2026-11-30 by session niamh-86, before a rate limit. Read this whole file before doing anything.

## Where to find things

- **This handover** lives on branch `handover-niamh-86` (pushed to the `bot` remote, `git@github-wmadden-electric:prisma/orm.git`) at `projects/ga-compat-additions/handover.md`. The same branch carries copies of the gitignored review files (`projects/ga-compat-additions/handover-reviews/`) and the registry research (`handover-reviews/registry-clash-report.md`). Read them from that branch with `git show origin/handover-niamh-86:<path>` or check it out in a scratch worktree. Do not merge this branch; it exists only to carry the handover.
- **The full transcript** of the session that did this work: `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-ga-compat-additions-d0192a/b3275d67-7542-45aa-8809-9b26ba4afbc2.jsonl`. Will's own messages are the user turns that are not tool results or system reminders. Read at least his messages from 2026-11-29 onward; several corrections there shape how this work must be done.
- **Project files on main:** `projects/ga-compat-additions/spec.md` and `plan.md`. The branches below change both.
- **The stream:** `projects/ga-compatibility/spec.md` (the compatibility policy) and `plan.md`, on branch `ga-compatibility` (not main). Section 1 is the goal, section 5.1 covers additions, section 6.1 stored formats. The stream lead was the session thucydides-56 (`local_3a52179f-44ee-4909-a23c-6e30572e1937`), which started this one.

## The goal

From `8.0.0`, an application upgrades to any later `8.x` with no changes. The compatibility policy (section 5.1) names additions that break code without removing anything. This project removes them before 8.0:

1. **Open and closed sets.** A union a user switches over (error codes, `kind`s) breaks the user's exhaustive `switch` when a release adds a value. Each exported set is declared in `packages/9-public/value-sets.json` as `open` (its type has a catch-all, `(string & {})` or a `{ kind: '%future added value' }` sentinel), `closed` (complete by its nature, fixed by another tool's protocol, or fixed by a decision record that says why), `input` (users only pass it in), or `type-parameter`. `pnpm api:sets` (`scripts/public-api/value-sets.mjs`) fails on an exported set that is none of these. Decision record: ADR 341.
2. **Error codes never disappear.** `pnpm api:compat:error-codes`. Merged (prisma/orm#31245).
3. **A name we add never hides or breaks a user's or an extension's name.** ADR 342 (new, on the name-clash branch).
4. **Interfaces users implement.** Done: the API check (ADR 336) already reports a new required member; no list needed.

Done means: each item merged with tests; ADRs updated; the spec matches; the stream plan (branch `ga-compatibility`) shows project 5 done; thucydides-56 adds the client half of the name rule to stream spec section 5.1.

## State of each piece

| Piece | Branch | Pull request | State |
| --- | --- | --- | --- |
| Sets outside the framework domain | merged | prisma/orm#31246 | Merged |
| Error codes never disappear | merged | prisma/orm#31245 | Merged |
| Sets in the framework domain (slice 1b) | `ga-compat-framework-sets` | prisma/orm#31257 | Draft. See below. |
| Name clashes (slice 3) | `ga-compat-name-clash` | prisma/orm#31259 | Draft, waiting on Will's design answer. See below. |
| Sets on unexported types (slice 1c) | not started | none | 65 sets listed in `projects/ga-compat-additions/unexported-sets.md` (on the framework-sets branch). Will was asked whether to start; no answer yet. Required by item 22 of `planning/rollout-8.0.md` on branch `planning/prisma-8-ga`. |

### Framework sets, prisma/orm#31257

- Two full Drive code reviews were run on it (`handover-reviews/framework-sets-final/`: round 1 on the whole pull request at 6e1d06e56f, round 2 on the fixes). An earlier independent check against the repo's docs found invented reasons for closing sets; they were fixed: a set is closed only on the three grounds above, and `CodecTrait` (ADR 214) and `ControlPolicy` (ADR 224) stay closed because those ADRs need it.
- At the time of writing, an implementer was merging the latest main and fixing the round-2 findings. See "Last state of the branch" at the end of this file for what was pushed.
- Round-2 findings still to fix if not done: 16 `orm-family-sql` break records whose reason names `CheckExpectation.expects` instead of `MigrationOperationClass`; open `ArgTypeKind` and note in plan.md's slice 1c section that `ArgTypeVariant`'s `kind` opens with it; replace the sentence added to ADR 224 with one that says only what ADR 224 decides (four values, fixed so each family's verifier and planner handle every value); reasons cut at six names; two small gaps in `value-sets.mjs`.
- The description is stale: it still describes a `blockOfAliasBase` helper and a `./psl-parser/type-alias-base` export that no longer exist, and its counts are old. Rewrite it from the branch (it must name every package whose `api-breaks.json` changed; also name the new error code `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN`, the new check that refuses two records of the same break, and the build-tool changes in `packages/0-config/tsdown/shell-build.ts`). Then the fresh-reader review (below), then mark ready.
- Changing the framework domain for this slice was agreed with Will on 2026-11-29. Moving code into the framework only so two families can share it was not, and was reverted.

### Name clashes, prisma/orm#31259

What it does now: `fragment` moves from `db.orm` to `db` (and `tx`, the serverless client and connections, Supabase's role-bound clients, SQLite, MySQL and MariaDB), so `db.orm` holds only the contract's names. An extension's aggregate operation is refused only for names in a fixed list of the collection members that exist in 8.0 (`reservedCollectionMemberNames`); for a member added later, the extension's operation wins on that client. ADR 342 records this; ADRs 020 and 259 are updated.

An independent review against the repo's docs found real problems, not yet fixed:

- Invented machinery for members that don't exist yet: an empty second list (`collectionMembersExtensionsMayTake`), a type `MemberAnExtensionMayTake`, and a test that its members are methods. The type also breaks a user's collection class in a case the policy does not accept. Plan: remove all three; until 8.0.0 a new collection member just goes on the reserved list.
- Overstated sources: ADR 214 asks for prefixes only on operators that replace a built-in one; ADR 342 and the description claim more. The policy accepts only "a member with the new member's name and a different type stops compiling"; ADR 342 claims more.
- When an extension takes a name we add later, our member cannot be reached at all; the policy says each name has a way to refer to it. ADR 342 must state this plainly as an exception and why (refusing breaks the app; our name winning changes what its code does).
- `fragmentMember` and `FragmentMember` are new exports the description does not name; ADR 259's list of added public names is not updated.
- An aggregate named `valueOf`, `toString` etc. now replaces the inherited method (before it was skipped); undocumented. Decide (refusing such names is simplest) and document.
- ADR 342 line 28 is garbled ("If it did..." refers to the wrong sentence). The ADR-INDEX row says a collection's builder methods and `using` each hold one kind of name, which ADR 342 itself contradicts.
- The project spec had been changed to drop a requirement without telling Will. It was restored on this branch: the project must decide, with evidence, how registries that our packages and extensions both add to handle a clash, and ADR 272 is again among the ADRs to update. Will was angry about the silent change; never change a spec's requirements without telling him.

The registry question (research in `handover-reviews/registry-clash-report.md`): column operators, aggregate operations and `using` methods refuse two contributions with one name at start-up. So a later 8.x adding a name a third-party extension already uses would stop that application starting, and the user could do nothing about it. Will agreed that is not acceptable. The recommendation put to him, **not yet answered**: a name from any package we publish (targets and first-party extensions such as pgvector and PostGIS) never refuses or hides a third-party extension's name; the extension's wins, and our own code calls our implementation directly, not by name. Only a clash between two third-party extensions is still refused, since a Prisma upgrade cannot cause it. `fns` currently lets a built-in silently win over an extension's function of the same name; that flips to match. The aggregate refusal at `contract emit` lives in `packages/1-framework`; changing it is covered by Will's permission to change the framework for this project's goals. Wait for his answer before building; if he answers in the new session, build it.

Also open with Will: the spec's line about extensions' aggregate operations differs from main's text (main moved them under `using`; we agreed with him to keep them beside the builder methods). He was asked whether to restore main's text too; no answer.

The branch has conflicts with main (last merged at 9977914e0a). Merge main as the first step of the rework.

## How to work here (from Will's corrections this session)

- **Never present a rule you made up as established.** Will: "I HATE IT WHEN YOU EXPRESS YOURSELF IN TERMS OF 'RULES'". Before writing a reason, a status, a list or a check, find the document that asks for it and quote it. If none does, say it is new and why it is needed. Check every claim about an ADR against the ADR. Independent reviewers found invented reasons, overstated ADRs and a silently narrowed spec in this project.
- **Read the ADRs touching a type before changing it.** An implementer opened `CodecTrait` and `ControlPolicy`, contradicting ADRs 214 and 224, because the brief said "if unsure, open it".
- **Every pull request passes `/drive-code-review` on its final commit** before it is marked ready; later commits need another round. Before opening or marking ready, a fresh reader reviews the title and description with the exact brief in Will's global CLAUDE.md, then rewrite.
- **A pull request with fixes pending is a draft.** Both are drafts now.
- **Heavy commands** (build, install, typecheck, multi-package lint, tests, `api:*`) only through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. No whole test suites. Put the same in every brief.
- **Commits:** `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`. Push with `git push bot <branch>`.
- **Plain English** to Will, short, no internal labels. He wants opinions argued from evidence, not deference.
- Orchestrator writes specs, ADRs and PR text; implementers (Opus, medium) and reviewers (Opus, high) are subagents. Treat a design as best effort: validate it.

## Practical notes on the API check records

- Each package has `packages/9-public/@prisma/<pkg>/api-breaks.json`; each record is `{path, export, test, fingerprint, kind, lastRelease, reason}`. After a merge with main, conflicts are usual: keep both sides' records, build (`pnpm build`), `pnpm api:update`, then `pnpm api:compat --only @prisma/<pkg>` per package; the check prints a ready record for each unrecorded break. Where an export has two records, keep the one whose fingerprint matches the build; its reason must name both causes. The branch now has a check that refuses two records of the same break.
- Example-app records live in `examples/last-release-errors.json`; check them with `pnpm api:compat:examples`. Main added a `count` field for identical errors on one line (the name-clash branch's own `column` field was dropped for it).
- Helper scripts used this session are in the old worktree's `wip/p5/` (gitignored, not carried over): union of records, combining printed records, dropping stale twins. The implementer's record rebuild script was `wip/fx/rebuild-records.mjs` in the framework-sets worktree. Rewrite them if needed; they are short.

## Last state of the branch

- `ga-compat-framework-sets` is pushed at c6cd46cadb, and main has moved again since, so it conflicts: merge main first (records as described above). It is otherwise at: latest main merged, round-2 findings fixed (ArgTypeKind opened, ADR 224 sentence replaced, 16 stale reasons fixed, reasons list every set, value-sets.mjs gaps fixed). 3,044 break records, one per export. **Not yet run:** `pnpm api:compat --only` for each of the 21 published packages against the rebuilt records; CI on c6cd46cadb will show it. Seven records kept a reason the trace could not confirm: listed in `handover-reviews/rebuild7.txt`; check them. The record-rebuild script is `handover-reviews/rebuild-records.mjs`. Still to do: CI green, a short review round on 06e846b454..c6cd46cadb (the round-2 fixes), rewrite the description, fresh-reader review, mark ready, follow to merge.
- `ga-compat-name-clash` is pushed at 9977914e0a, clean, conflicting with main. Rework as described above once Will answers the registry question.
- The session's main worktree was on branch `ga-compat-open-sets` (already merged as #31246); nothing there needs keeping.
