# Fix round 8: final review round 7, storage takeovers PR 1

Same branch and rules as `d02-brief.md` (tests first, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, stage files by path, do not push, never /tmp). Leave the swap behaviour alone.

I committed two doc edits on top of yours (`2d36945f7b`, `c02e525735`): the ADR 240 section now states the rule and its reasons only, and the Migration System doc's same-storage bullet is short and points at ADR 240 for snapshot replacement. Keep docs at that altitude: design intent and reasons, short sentences, no mechanism lists.

Read the round-7 reviews under `projects/migration-statements/slices/storage-takeover/reviews/`.

1. **F31 and design 1: the unreadable-snapshot error keeps the underlying error's fix.** `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE` leads with the fix and next actions of the error that made the file unreadable (for example the upgrade instructions for a content mismatch or a file a pre-release wrote), and only then the generic "restore from version control, or delete the folder" fallback. `migration plan` and `db update` give the same remedy for the same file. Remove the claim "a later command writes it again" unless it is true for that case. Replace the stand-in error in the mismatch test with the real one. Add one sentence to ADR 240 if the remedy list there needs the upgrade case.
2. **F32 and design 2: foreign-key advice under `migration plan` at one storage.** The target words its foreign-key advice so it is true of any delete of those rows (cascade, set null, set default, restrict), and the question keeps it when `--delete` is not offered, since the user is told to delete the rows by hand. Drop only the "fails the apply" clause there. Update the unit test that pins the omission, and the journey text.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass, and the reused-storage journeys pass after one filtered build. Append to `d01-notes.md`. Report per item and tests that failed first.
