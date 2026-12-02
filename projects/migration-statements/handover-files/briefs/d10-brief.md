# Fix round 9: review round 8, storage takeovers PR 1 (prisma/orm#31295)

Same branch and rules as `d02-brief.md` (tests first, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, stage files by path, never /tmp). The branch now has a merge of `origin/main` and is pushed; commit on top and do not push (I push). After the merge the local `dist` is stale: `db-update-statements.test.ts` fails on `databasePoliciesOf`. One filtered build of what the CLI and the journeys need is fine, under the lock.

Read the round-8 reviews under `projects/migration-statements/slices/storage-takeover/reviews/`.

1. **F33 and design 1:** one delete-the-folder route in the unreadable-snapshot refusal, the warning and `nextActions`, with its cost (`db update` can no longer tell when new data takes old storage; refs or `--from` naming it find nothing). The cause's own fix comes first; if that fix is itself "delete and write it again", fold the cost into it rather than offering a second delete.
2. **F34:** `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`, `storeOriginSnapshotSteps`, `originSnapshotRecovery`, the error reference entry and the skill row no longer say `db update` stores a snapshot only when it advances a ref, and no longer tell the user to create or move a ref for that. Fix `statement-errors.test.ts`.
3. **F35:** SQLite's foreign-key advice says rows "may reference" these rows.
4. **Design 2:** record in `deferred.md` that the snapshot store raises `MIGRATION.INVALID_JSON` with a migration-package fix, so `migration plan --from <hash>` shows advice that does not fit a snapshot, and the CLI's `keepsFix` table works around it.
5. **Docs:** in the Migration System doc, "The origin of `db update`" paragraph gives only the reason `db update` refuses on an unreadable snapshot; the cause-to-remedy list belongs in the error reference.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass, and the reused-storage journeys pass. Append to `d01-notes.md`. Report per item, tests that failed first, and the exact journey counts.
