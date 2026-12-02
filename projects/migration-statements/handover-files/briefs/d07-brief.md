# Fix round 6: review round 5, storage takeovers PR 1

Same branch and rules as `d02-brief.md` (tests first, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, stage files by path, do not push, never /tmp). Leave the `migration plan` swap behaviour alone.

Read both round-5 reviews under `projects/migration-statements/slices/storage-takeover/reviews/`. These are small; do them in one pass.

1. **Unreadable entry (design 1).** One meaning of "unreadable" shared by the snapshot step and `readAppOrigin`: an entry no command can read (does not parse or does not deserialize) is treated as absent, replaced, and the command says so in one line. Aggregate or planner failures keep the entry with a warning. `db update` must not pass `answered` as true when it planned without the entry. ADR 240's sentence says exactly this. Tests for each case.
2. **Family names a target (design 2):** `sql-check-constraint-ir.ts` says "a target may record only the columns the predicate names", no target named.
3. **One text (design 3):** the kept-snapshot warning and the `db update` question note build their shared reason from one text.
4. **F27:** the same-storage route also offers `migration plan --rename <subject>:<new>` to record the answer with no database, for projects whose policy refuses `db update`. Check that it works and test it.
5. **F28:** the warning after `db update --delete` at an unchanged storage is worded per kind of subject (rows for a model, values for an enum member or field) and does not tell a user who already followed the route to do it again. Pin it in journey P3.
6. **F29:** the enum route names the stored value to replace (for example `"cancelled"`) and says not to use the new member that stores the same value.
7. **Field route (referred by design):** check whether the "clear the values" branch with no rename offered can be reached, and what it means for a required column; fix or remove it.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass, and the reused-storage journeys pass after one filtered build. Append to `d01-notes.md`. Report per item and tests that failed first.
