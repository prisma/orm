# Fix round 5: review round 4, storage takeovers PR 1

Same branch and rules as `d02-brief.md` (tests first and check they can fail, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, do not push, never /tmp). Leave the `migration plan` swap behaviour alone. Stage only your own files, by path: two implementers sharing one staging area mixed commits last round.

Read both round-4 reviews: `projects/migration-statements/slices/storage-takeover/reviews/system-design-review.md` and `reviews/code-review.md`. Our judgment below; where the code shows better, do better and say why.

## Code review

- **F23:** the same-storage route must work for every kind of subject. Order: change the data by hand in each database first (delete rows for a model; for an enum member or a field, say what to change the values to, since a NOT NULL column cannot be emptied), then run `db update --delete <subject>` once to record it. The text says what that run does. Add `migration plan` journeys following the route for a required enum column and for a field, as well as the model.
- **F24:** the kept-snapshot warning, and the question when it is asked under an unchanged storage, say that the answer applies to every database at this storage, that a database created at the new contract holds new rows, and that the answer should be given on a database that holds the old data (`--rename` keeps rows in either). Test the wording. The lasting fix (each database records its own contract) stays in `deferred.md`; make sure this case is named there.
- **F25:** the snapshot step must never fail a command after the database changed. Any exception or failure while judging (unreadable snapshot, aggregate not built, planner error) means "cannot tell": keep the snapshot, warn with the real reason, let the ref advance. Tests for each failure.
- **F26:** a journey or integration test with the real PostgreSQL planner: `db init` twice at one storage, the contracts differing only in ways that change no storage (for example a model name with `@@map` unchanged, a text enum and an expression index present), and the snapshot is replaced with no warning. If the real planner does not give an empty plan, fix that or say why.

## System-design review

1. One offline-plan function shared by `migration plan` and the snapshot step (`runPlannerLeg` or a common helper), and one failure rule, stated in one sentence in ADR 240.
2. Make the contract-side check dependencies explicit so the agreement between `migration plan` and `db update` is by design, add a test that pins it, and fix the Migration System doc sentence to describe what the planner uses.
3. Rename `recordAppliedContract` / `applied-snapshot.ts` to say what they do now (for example `recordStorageContract`).
4. Spec: add a "built as" line under decisions 1 and 2 pointing at ADR 240 and the route.
5. `deferred.md`: the key-column route by hand for projects that deploy with `db migrate`; the same-storage refusal branch that no known contract reaches (or call it a defensive check in code if that is what it is); ref advancement writing an absent entry for a space at another storage, unless you fix it here.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass. Append to `d01-notes.md`. Report per item, departures, and tests that failed first.
