# Round 41: round 40 review findings (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites; full cached `pnpm build` under the lock, never single packages; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push). Do not edit `wip/storage-takeover/pr-head.md` or `pr-tail.md`.

Fix every finding in `projects/migration-statements/slices/storage-takeover/reviews/merge-r40-system-design-review.md` and `merge-r40-code-review.md`:

1. **Key-column route names (both reviewers).** The user follows the route after the change ran, so name the referring table and column by their names after the plan's renames (`CurrentNames`, as the key lookup does). Whole-text test with the referring table and its column renamed in the same change.
2. **Test the renamed-key lookup** in `appliedForeignKey`: rename the referring table, its column and its namespace, and assert the key still appears in the route (whole text).
3. **The published hook's shape.** Settle it now, since the interface is published and required: either the target returns whole statements (as `TableRenameByHand` does) or the family writes the joining words itself; no sentence pieces whose grammar depends on the target's wording. Pick the name that says what it is (the reviewer suggests `ForeignKeyChecksOffByHand`), and make the interface doc and the property doc agree on when a target supplies it. Update the API list, break-record fingerprints, the extension upgrade note and `api-section.md`; `check-api-section.mjs` must print `ok`.
4. Smaller: K1.06 asserts "FOREIGN KEY constraint failed"; K2.03 asserts the whole route; rename `migrationPlanStatements`/`migrationPlanStatementFlags` so each says what it takes; reattach the SQLite planner class's doc comment; wrap the `CONTRACT_SNAPSHOT_IS` doc comment within the line limit; reorder the error reference sentence.

## Done when

The changed test files pass and assert whole texts; typecheck and lint for every touched package and the integration tests; `lint:deps`, `lint:ratchets`, `check:error-reference`; API checks; the three reused-storage journeys; `messages.md` updated. Append "Round 41" to `d01-notes.md`. Report departures and exact test counts.
