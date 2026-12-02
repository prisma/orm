# Fix round 10: review of the main merge, storage takeovers PR 1 (prisma/orm#31295)

Same branch and rules as `d02-brief.md` (tests first, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, stage files by path, do not push, never /tmp).

Read `projects/migration-statements/slices/storage-takeover/reviews/merge-r29-code-review.md` and `merge-r29-system-design-review.md`. Fix every finding:

1. **F67 and F68:** a snapshot write that fails after the database changed becomes a coded warning in the result (for example `MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN`, with an error-reference entry and the error-code check passing). When the run answered statements, the warning says the answer was not recorded, so the next run asks again, and how to repeat it safely (the same statements; `--delete` deletes again). No "without statements" for `db init`. If error codes are a recorded value set (`pnpm api:sets`, api.txt), update the records.
2. **F69:** add the missing tests: the snapshot stored in the plain CI case; a failed write after statements were answered; the unreadable-ref-file test in `db-update.test.ts` checks exit 0 and `MIGRATION.REF_NOT_WRITTEN` again.
3. **F70:** the app upgrade note says the snapshot is written also in CI and with `--no-advance-ref`, so pipelines may write into `migrations/snapshots/`.
4. **R29-1 and R29-2:** one short consequence in ADR 343 (pipelines now write snapshots, and `db update --rename` there can replace a tracked one; why accepted; it helps only where the checkout keeps it). Two sentences in ADR 240: a write failure after the apply is a warning, and when it carried an answer the warning says the answer is lost.
5. **R29-3:** correct each false sentence the review lists in ADR 343, the error reference and the Migration System doc. If `db update` really fails on a store it cannot read, say that; check the code first.

Docs: design intent and reasons only, short sentences, no mechanism lists.

Done when the changed test files, CLI typecheck and lint, `pnpm lint:deps`, `pnpm lint:ratchets`, the error-code check and upgrade coverage pass, and the three reused-storage journeys pass. Append "Round 30" to `d01-notes.md`. Report per item, tests that failed first, and exact journey counts.
