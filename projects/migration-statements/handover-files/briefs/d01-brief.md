# Dispatch 1: storage takeovers on PostgreSQL and SQLite, and the CLI

**Worktree:** `/Users/wmadden/Projects/prisma/orm/.claude/worktrees/migration-statements-handover-494725`. **Branch:** `gandhi-65/storage-takeover-sql`, cut from `origin/main`. Commit there; do not push. Write working notes to `wip/storage-takeover/d01-notes.md`.

## What to build

Pull request 1 of `projects/migration-statements/slices/storage-takeover/spec.md` (section "Delivery"). Read that spec in full first; its "Decisions" section is what we chose. Evidence that the faults exist on main: `wip/intent-audit/check-report.md` items 2, 3 and 7 (`Role`).

The spec is our best judgment, not a fixed spec. Its purpose is fixed: a user's rows never silently become another model's or member's rows, and no question offers an answer that is then refused. The mechanism is open: where the code shows a decision wrong or worse than an alternative, say so with evidence in your notes and in your report; decide yourself when it does not change what users are promised, otherwise stop and report.

Also read, in full: `projects/migration-statements/spec.md`, ADR 324, `docs/architecture docs/subsystems/7. Migration System.md` (statements sections), `docs/design/00-purpose/project-intent.md`, and the `.agents/rules` the repo's `AGENTS.md` lists for tests.

Start with decision 7: probe whether a removed field and a new field sharing a column are paired silently. If so, include fields.

## Rules

- Tests first: each acceptance criterion in this PR's scope gets a failing test before the fix. Check each new test can fail by breaking the code it covers.
- Run one test file at a time, with the package's `pnpm test <file>`. Never run a whole suite, a whole-repo build, or a check over every package: many sessions share this machine and it crashed under load. Wrap every command that builds, installs, typechecks, lints or runs tests in `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`, which serializes heavy commands across all sessions. Run node and pnpm through `mise exec --`.
- Never change `packages/1-framework` outside `3-tooling/cli`. If a decision needs to, stop and report.
- Commit with `mise exec -- git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`. No AI attribution lines. Never rewrite history.
- Docs: the architecture docs state design intent, not current behaviour or usage. Keep every sentence you add short. Update ADR 324 and the Migration System doc as the spec's "Records to update" says, for this PR's scope; add the upgrade-note fragment under `upgrade-instructions/pending/` (see the `record-upgrade-instructions` skill).
- Update `projects/migration-statements/plan.md`: add a row for this slice to "At a glance", state "Built, in review"; and `deferred.md` entries this closes.
- Never write to `/tmp`.

## Done when

Each changed test file passes on its own; typecheck and lint pass in each changed package; `pnpm lint:deps` passes; `node scripts/list-error-codes.mjs --verify docs/reference/error-reference.md` passes if you touch errors.

## Report

Plain English, short: what you built per acceptance criterion, which test failed first, every place you departed from the spec and why, the commits, each check with its result.
