# Fix round 2: manual QA faults, storage takeovers PR 1

Same branch and rules as `d02-brief.md` (tests first and check they can fail, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, do not push, never /tmp).

Read the QA report: `projects/migration-statements/manual-qa-reports/2026-11-30-qa-reused-storage-sql.md`. Commit it with your fixes. Scratch projects are in `wip/storage-takeover/qa/` if you want to reproduce.

Leave the swap behaviour of `migration plan` (identical tables trading places) as it is; that point is open with Will.

1. **The two-migration route for `--delete` under unchanged storage reaches only one database** (fault 1). A route that starts and ends at the same storage hash is skipped by every other database at that hash. Find a route that reaches every database (for example a data-only migration, if the migration graph supports one at an unchanged hash), and test it with two databases. If no such route exists, the question must not promise one: say plainly what the user can do and what it does to other databases. Record what you found.
2. **Removed multi-table variant whose table a new root model takes** (fault 2). The question offers a rename that fails on PostgreSQL and leaves an orphan row on SQLite. Do not offer the rename for this case, and refuse it with a working route if typed. Offer `--delete` only. Tests on both databases.
3. **PostgreSQL native enums** (fault 3). Probe on `origin/main` whether `--rename Status.A:Status.B` works for a native enum at all. If statements on native enums already fail on main, that is an older gap: add a row for it to `projects/migration-statements/plan.md` under the intent-audit additions, with the evidence, and do not fix it here. If they work on main, the reused-value case must be asked about for native enums too: fix it here.
4. **One answer covers every database at that hash** (fault 4): one sentence in the user-facing docs and the prisma-8 skill where the question is described.
5. **Required-column precheck advice** (fault 5): when a member already stores the value, the advice names that member's rename and drops the untrue sentences.
6. **Field question** (fault 6): offer `User.nick:User.alias`, the field stored in the reused column, as the model question does.
7. **Wording** (fault 7): the model question says the new model is stored in the removed one's table; the enum question says the new member stores the value; the cascade text no longer says deleting rows keeps them; the same-storage text names what to remove; quote the PostgreSQL `Add column` label this PR added; fix the duplicate SQLite "Recreate table" lines if this PR caused them. SQLite label quoting in general is a recorded follow-up; leave it.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass. Append to `d01-notes.md`. Report per item, departures, and tests that failed first.
