# Handover: the migration statements project (TML-3474), 2026-12-02

From gandhi-65, which was rate limited. This is a handover document, not part of the project's design record. Delete it when the project closes.

## What the project is for

When `migration plan` or `db update` would lose data, the user must say what they mean with a statement, on the command line or at the prompt:

- `--rename old:new` keeps the data under a new name;
- `--delete X` lets the data go;
- `--allow X` permits an access change;
- `--convert` and `--backfill` write a conversion or fill a new required field in `migration.ts`.

Nothing that loses data runs silently.

- Linear plan issue: TML-3474 (https://linear.app/prisma-company/issue/TML-3474/plan-migration-statements).
- Spec: [`spec.md`](./spec.md), with its Definition of Done.
- Plan and state of every slice: [`plan.md`](./plan.md).
- Recorded open questions and deferred work: [`deferred.md`](./deferred.md).

## Where things stand

Slices 1, 2, 3a, 3b, 4a, 4p and 4b are merged, and so are both stored-name rename PRs and the consent-error first line. The plan's table lists every PR.

**In review: storage takeovers, PR 1 (SQL), prisma/orm#31295.**

- Branch `gandhi-65/storage-takeover-sql`, pushed through the `bot` remote. Head is `2e198f9690`, ready for review, with main merged in at `13ac47d1ea`.
- What it does: a removed model, field or enum value whose table, column or stored value a new one takes is now asked about, on PostgreSQL and SQLite. Before this change the rows silently became the new model's.
- Spec: `projects/migration-statements/slices/storage-takeover/spec.md` on that branch.
- The PR description explains the design, including the shared contract snapshot. Its source is in [`handover-files/`](./handover-files/): `pr-head.md` + `api-section.md` + `pr-tail.md`.

Since its first review, every user-facing message the PR adds was rewritten at Will's request ("ensure your public-facing text … passes /write-for-a-reader"). That took rounds 33 to 42. Each round had a fresh reader, a two-pass `/drive-code-review`, and fixes. Manual QA against real databases ran in round 37 and found no high or medium faults. The round 42 review found no defects. `handover-files/messages.md` lists every message as a user now sees it.

## What to do next, in order

1. **Follow #31295 to merge.**
   - Auto-fix is on for it. When Will approves, turn on auto-merge (squash) and watch until it merges. `handover-files/wait-pr.sh` was the watcher.
   - If main moves and conflicts, merge `origin/main` (never rebase).
   - If the conflict is in `api.txt`, regenerate it with `pnpm build` then `pnpm api:update`; the repository forbids hand-merging an `api.txt`.
   - For conflicting `api-breaks.json` records, keep main's reason plus this branch's added sentences, then recompute fingerprints with `resolve-breaks.mjs`.
   - Then run `api:check`, `api:compat`, `api:sets` and `api:break-reasons`.
   - Keep the description's API section passing CI's "API changes" check: run `check-api-section.mjs <main-commit> pr-body.md`, which must print `ok`. Publish the description with `gh api -X PATCH repos/prisma/orm/pulls/31295 --input <json>`, because `gh pr edit` fails on the bot's token.
   - Both scripts import repo files by relative path. Copy them into `wip/storage-takeover/` in the worktree before running them.
   - After it merges, tick its row in `plan.md` (it already says Merged on the PR branch) in the next project PR.
2. **Storage takeovers, PR 2: MongoDB.** This one is not started. MongoDB pairs a removed root model with a new one by collection (`mongo-statement-planning.ts`, `destinationModelOf`), and that pairing must stop, with the same question as PR 1. The design in PR 1's spec covers all three databases. Read the SQL PR's spec, ADR 324 and ADR 240 first. MongoDB stores a "rename" by matching contract keys. Write a slice plan, then build through the Drive process.
3. **The intent-audit additions** ([`plan.md`](./plan.md), "Before close-out"). There are nine items. Their state after #31295:
   - **Partly done:**
     - Item 1: a variant renamed to a model that is not a variant is now refused. Counting a removed model's rows when a table is renamed remains.
     - Item 2: done on SQL. Done everywhere once PR 2 lands.
     - Item 7: the "Role" case is fixed. The other refusals with no working route remain.
     - Item 8: the doubled `--allow` is partly fixed. The re-offered refused rename and the `--dry-run` command remain.
   - **Not started:** items 3 (TML-3720), 4 (TML-3564), 5 and 6.
   - **Needs Will's decision:** item 9, whether PostgreSQL native enum values are subjects of statements.

   The plan says each item must be checked again against main before it is built.
4. **Close-out:** the checklist at the end of `plan.md`. In short:
   - verify the Definition of Done;
   - write the project ADR and rewrite ADR 001 and ADR 028;
   - fix the Migration System doc's contradictions;
   - renumber the duplicate ADRs 324 and 325;
   - run the final retro;
   - migrate long-lived docs;
   - strip references to the project folder;
   - triage `deferred.md`;
   - delete the folder.

   Also close or narrow TML-3563 and TML-3565.

## How to work here

- **Process.** Use the Drive process (`/drive-process`). For each slice, Will settles the design, then you build without interrupting him.
  - For each slice: dispatch implementers (Opus, medium effort) with a written brief, run `/drive-code-review` (two passes, Opus, high effort, no walkthrough) on every new tip, fix every finding, then do manual QA.
  - Have a fresh reader review the PR description, using the `write-pr-description` skill.
  - The orchestrator runs on Fable, medium effort.
- **User-facing text.** Every user-facing message must pass `write-for-a-reader`.
  - The term rules agreed in this work are in `handover-files/briefs/d15-brief.md` through `d18-brief.md`, for example "Your contract removes …" and "the databases whose structure already matches your contract".
  - The CLI may not say "table" or "column". The SQL family may.
  - Write the target texts yourself, whole, and have an implementer put them in. Patching sentence by sentence did not converge.
- **Machine limits.**
  - Never run whole test suites or whole-repo builds. Run one test file at a time with `pnpm test <file>` from the package.
  - Wrap every build, typecheck, lint or test in `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, and use `mise exec --`.
  - A full `pnpm build` is cached and is allowed, under the lock. Never build single packages.
- **Git.**
  - Commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, with no AI attribution lines.
  - Push only through the `bot` remote.
  - Never rebase, amend or force-push.
  - Never change `packages/1-framework` outside `3-tooling/cli`.
- **Drafts.** A PR is a draft only while you know of changes you still intend to push. Turn on Auto-fix when you open a PR, and auto-merge after approval.
- **Folders.** `wip/` and `projects/**/reviews/` are gitignored. Copy anything the next agent needs onto a branch, as this handover does.

## Files in this handover

- [`handover-files/d01-notes.md`](./handover-files/d01-notes.md): round-by-round log of PR 1's build, fixes, merges and departures. The latest rounds are at the end.
- [`handover-files/messages.md`](./handover-files/messages.md): every user-facing message PR 1 adds, as the user sees it.
- [`handover-files/briefs/`](./handover-files/briefs/): every implementer brief, `d01` to `d21`. The later ones hold the agreed terms and texts.
- [`handover-files/review-files/`](./handover-files/review-files/): the last two `/drive-code-review` rounds (r41 and r42).
- `handover-files/pr-*.md` and `api-section.md`: the PR description's source.
- `handover-files/check-api-section.mjs`, `resolve-breaks.mjs` and `wait-pr.sh`: the helper scripts.

## Context to read

- This session's transcript is `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-migration-statements-handover-494725/7f910527-65d3-4ba9-998d-904c842bbbcc.jsonl`. It is JSON lines, and large: search it, do not read it whole. Earlier sessions are summarised at its top.
- The project memory note is `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm/memory/project-migration-statements.md`. It is the history of the orchestrators before this one.
- The design docs to read before any design discussion:
  - `docs/glossary.md`;
  - `docs/architecture docs/subsystems/7. Migration System.md`;
  - ADRs 240 (contract snapshots), 324 (matching a removed object to a new one), 331, 343 (refs in CI) and 309 (value objects as storage).
