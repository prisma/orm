# Fix round 3: review round 2, storage takeovers PR 1

Same branch and rules as `d02-brief.md` (tests first and check they can fail, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, do not push, never /tmp). Leave the `migration plan` swap behaviour alone; it is open.

Read both round-2 reviews in full: `projects/migration-statements/slices/storage-takeover/reviews/system-design-review.md` and `reviews/code-review.md`. Our judgment on each is below; where the code shows better, do better and say why.

## Code review

- **F10 (data loss):** a field moved from a base model to a variant in the same table and column must keep its column, as on main. Limit reused columns to a new field of the same model (spec decision 7). Test that fails today.
- **F11:** no question may be asked with no answers, and none may offer an answer that is then refused. Under the same storage, the changed-variant and type-change branches get the same `deleteUnavailable` treatment. For a removed variant with no fields of its own on SQLite, choose a result that is not a dead end and does not silently lose rows; say what you chose and why.
- **F12:** `memberStoring` excludes members the origin enum already has, so the advice never names a rename the resolver refuses. Test the upgrade note's merge case.
- **F13:** a reused column that is a primary key or is referenced by another table's foreign key: do not offer a `--delete` that cannot apply. Refuse with a route that works, or make the delete work. Verify against real PostgreSQL and SQLite in a journey.
- **F14:** dropping the reused column in the working schema must drop only the checks that name that column. Add a journey against real PostgreSQL with a check on another column: the plan adds no check operations.
- **F15:** the refusal under a policy that forbids destructive operations mentions `--rename`.

## System-design review

1. `db init` and `db sign` without a ref replace the snapshot when they apply, as `db update` does (`db init --db` must not leave the repeat-question trap). Test `db init --db` then `db update --db`. ADR 240's text covers exactly what the code does, including `migration plan`.
2. Record the route through a migration from a storage to itself carrying a data invariant (ADR 208) in the existing `deferred.md` entry about the refused self-edge migration.
3. `db update --delete` under a storage other databases may share says in its output that other databases at that storage will not be asked. One line.
4. Do not assume a model's storage has a `fields` key in the CLI; read it defensively through a type guard. Record the CLI's second computation of "stored where the removed one was" as debt next to the `snapshotHolds` entry in `deferred.md`.
5. ADR 324: one line that native PostgreSQL enums are not covered yet (plan row 9).
6. The refusal of a variant renamed to a plain model gives a complete route, including how the data is copied and changing `@@map` back.
7. Move snapshot replacement out of `ref-advancement.ts` into its own module and stop passing the stand-in ref name `'db'`. Rename `CallWithCompanions` if `companions` is now optional. Remove "takeover" from the upgrade note id and test names.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass. Append to `d01-notes.md`. Report per item, departures, and tests that failed first.
