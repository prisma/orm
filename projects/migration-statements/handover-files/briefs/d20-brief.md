# Round 40: round 39 review findings (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites; full cached `pnpm build` under the lock, never single packages; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push). Do not edit `wip/storage-takeover/pr-head.md` or `pr-tail.md`.

Fix every finding in `projects/migration-statements/slices/storage-takeover/reviews/merge-r39-system-design-review.md` and `merge-r39-code-review.md`:

1. **Repeated `--allow` collapsed (regression from round 39).** `db update` needs one `--allow X` per question. Keep the consent flags as given (no `Set`), deduplicating only where `db update` itself does (`--delete`). Test with two access changes on one model: the printed re-run must carry both and must run.
2. **Key-column route untrue on SQLite.** Make the route true on each target. If the steps differ by target, let the target supply them through the SQL family's existing target interface (a new method on the family's statement-planning target is fine; no framework change). On SQLite say what really works (for example a rebuild, or `PRAGMA foreign_keys`, and `PRAGMA foreign_key_check` afterwards), and assert the SQLite text in journey K1.
3. **Route tests and names.** Test several blocking keys, blocking and overwriting keys together, and cascading keys beside blocking ones. Name each column with its table (`column "author_id" of table "posts"`).
4. Smaller: assert the whole text in the `db-update-advice-target.test.ts` prompt case; test `migrationPlanStatements` at each call site or test the helper once and the call sites through their advice; drop `--allow` at `planningRefusedError` too; one list of the verbs `migration plan` accepts (remove `MIGRATION_PLAN_VERBS` in favour of `migrationPlanStatementVerbs`, or the reverse); `appliedForeignKey` must not tell the user to add back a key the destination contract removed; fix the two stale docs (error reference for `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE`, doc comment on `CONTRACT_SNAPSHOT_IS`).
5. Record the variant question with no verbs under `migration plan` at an unchanged structure in `projects/migration-statements/deferred.md` if it is not already there.

## Done when

The changed test files pass and assert whole texts; typecheck and lint for every touched package and the integration tests; `lint:deps`, `lint:ratchets`, `check:error-reference`; API checks and `check-api-section.mjs` if an export changed; the three reused-storage journeys; `messages.md` updated. Append "Round 40" to `d01-notes.md`. Report departures and exact test counts.
