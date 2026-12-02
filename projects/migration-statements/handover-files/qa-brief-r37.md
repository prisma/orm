# Manual QA: reused storage on PostgreSQL and SQLite (storage takeovers PR 1)

Worktree `/Users/wmadden/Projects/prisma/orm/.claude/worktrees/migration-statements-handover-494725`, branch `gandhi-65/storage-takeover-sql` at its current tip. Do not change production code, commit nothing, do not push. Never write to /tmp; use `wip/storage-takeover/qa/`.

Read first: `projects/migration-statements/slices/storage-takeover/spec.md` (the scenarios and acceptance criteria), `wip/storage-takeover/d01-notes.md` (what was built and where it departs), and one earlier report in `projects/migration-statements/manual-qa-reports/` to see how QA drives the CLI against real databases here.

Act as a user and an agent using the CLI. Drive the built CLI from a scratch project under `wip/storage-takeover/qa/`, with real rows, on PostgreSQL and SQLite, through `db update` and `migration plan` + `migration apply`:
- a removed model whose table a new model uses: no flag, `--rename`, `--delete`; the run after each answer asks nothing;
- the same with the new model also adding a column;
- a removed field whose column a new field uses, including a column with a named index;
- a removed enum member whose value a new member stores, optional and required column; the `Role` case (`A = "a"` removed, `V = "v"` kept-name, `N = "a"` added);
- a removed multi-table variant whose table a new model uses;
- a table referenced by another with `ON DELETE CASCADE`: does the question say what `--delete` will also delete?
- `migration plan` when the storage hash does not change: what is offered, and does every offered flag work?
- `db update --db <url>` without `--advance-ref`, run twice.
Follow every flag a question or refusal offers. Check that the data afterwards is what the answer promised. Read every message as a user who knows nothing of the internals: is it clear, true, and does it say what to do?

Machine limits: Will runs many sessions on this machine and it crashed under load. Never run a test suite or a whole-repo build. The full cached build is current at commit b7ad881538; do not build again. Wrap every build, install or test command in `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`. Run node and pnpm through `mise exec --`.

Write the report to `projects/migration-statements/manual-qa-reports/2026-12-01-qa-reused-storage-sql-messages.md`: each scenario, the commands, what happened, and each fault with its severity. Short, plain English. Reply with the faults list.

This round's focus: every user-facing message was rewritten for a reader with no context. For each message you meet, check that it is true of what then happens to the data (especially what `--delete` does to a new field that is optional, has a default, or is required, and to a required or list enum field), that every command and flag it gives works as written, and that it reads clearly. `wip/storage-takeover/messages.md` lists the texts you should see. Use a fresh scratch folder `wip/storage-takeover/qa/r37/`.
