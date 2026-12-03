# `updateAll` and `updateAndCount` take a callback — Dispatch plan

**Slice spec:** [`spec.md`](./spec.md)
**Linear:** none, by the operator's choice.
**Parent branch:** `worktree/orm-update-expressions` (pull request #31237) until it merges, then `origin/main`. The diff of this slice is measured against the parent branch.

## Line budget

The operator accepts at most 1,000 changed hand-written lines in the pull request; the target is 800. After every dispatch the orchestrator measures the diff against the parent branch, leaving out `projects/` and the generated `api.txt` files. If the running total plus the estimates of the remaining dispatches exceeds 1,000, work stops and the operator decides.

| Dispatch | Estimate (changed lines) |
|---|---|
| 1 | 110 — source 10, type tests 50, upgrade instructions 50 |
| 2 | 450 — source 200, type tests 130, unit tests 120 |
| 3 | 180 — integration tests |
| 4 | 70 — README |

## Dispatches

Every dispatch writes its tests before the implementation, follows the repository rules in `CLAUDE.md` (no code comments, no `any`, no bare `as` in production code, `pnpm` only, no change under `packages/1-framework`), and commits its work on this branch with explicit staging and sign-off. Implementers run on Opus at medium effort and the reviewer on Opus at high effort, as `drive/calibration/model-tier.md` requires.

### Dispatch 1: accessor fields carry `input`

- **Outcome:** Each field of the ORM model accessor has the type-only `input` member when the contract has a `FieldInputTypes` entry for it. Type tests show that `fns.eq(p.status, <a string that is not a member>)` is rejected and that a member value, a `where` shorthand and the comparison methods compile as before. Upgrade instructions for application and extension authors describe the stricter `where`. The repo-wide typecheck has no new error.
- **Builds on:** The slice spec, section "The accessor's fields gain the type-only `input` member".
- **Hands to:** An accessor whose field expressions can be told apart by enum, which dispatch 2's value type reads.
- **Focus:** `ScalarModelAccessor` in `packages/3-extensions/sql-orm-client/src/types.ts`; a type test file in that package; `upgrade-instructions/pending/<name>/` with the audiences `pnpm check:upgrade-coverage` requires, written with the `record-upgrade-instructions` skill. No run-time change. No change to comparison methods.
- **Gates:** `pnpm build`, then `pnpm typecheck --continue` with no `error TS` outside the known failure of `prisma7-adoption#typecheck`; `pnpm --filter @internal/sql-orm-client test`; `pnpm --filter @internal/sql-orm-client lint`.

### Dispatch 2: the callback form in the ORM client package

- **Outcome:** `Collection.updateAll` and `Collection.updateAndCount` accept a callback with the signature in the slice spec. `ScalarUpdateValues` is exported. Type tests cover every accepted and rejected case the spec lists under "Slice-specific done conditions" and "Pre-investigated edge cases". Unit tests show the `UPDATE` each form produces: an expression in `SET` for an expression returned from a callback, a bound parameter for a plain value, a bound parameter for an object-form value that has a `buildAst` method, assignments in the returned order with update defaults after them, the empty result behaving as `{}` does today, and `ORM.CAPABILITY_MISSING` for a key column set by an expression without `RETURNING`.
- **Builds on:** Dispatch 1's accessor.
- **Hands to:** The feature, complete inside the package and tested against the mock runtime, for dispatch 3 to run on real databases and dispatch 4 to document.
- **Focus:** `types.ts`, `collection.ts`, `mutation-statements.ts`, `exports/index.ts`; `statement-graph/storage-rows.ts` only if a marked value does not pass through field mapping and update defaults unchanged. `updateAssignments` and `upsertAst` keep binding every value. No existing type test changes. Single-row `update`, the relation mutator and variant table reads are other slices.
- **Gates:** `pnpm build`; `pnpm typecheck --continue` as in dispatch 1; `pnpm --filter @internal/sql-orm-client test` and `test --coverage`; `pnpm --filter @internal/sql-orm-client lint`; `pnpm lint:deps`; `pnpm lint:ratchets`.

### Dispatch 3: the callback form on four databases

- **Outcome:** Integration tests run `updateAll` and `updateAndCount` with a callback that returns a plain value, a column copy and `fns.raw` in one call, on Postgres and SQLite (`test/integration/test/sql-orm-client/`) and on MySQL and MariaDB (`packages/3-targets/mysql/3-live-tests/test/suites/orm-writes.ts`). Each asserts the whole result with an explicit `select`, and that one `UPDATE` carried the assignment.
- **Builds on:** Dispatch 2's feature.
- **Hands to:** Evidence that every adapter renders the statements, which the README section in dispatch 4 can state.
- **Focus:** Tests only, unless a database shows a defect; a defect is fixed in the ORM client with a unit test, and a defect in an adapter stops the dispatch and goes to the operator. The orchestrator starts the MySQL and MariaDB containers (`docker compose up -d --wait mysql mariadb`) and passes `MYSQL_URL` and `MARIADB_URL` to the dispatch.
- **Gates:** the new and changed integration test files pass; the MySQL live-test suite passes against both containers; `pnpm typecheck --continue` as above; lint for each touched package.

### Dispatch 4: README and the public API record

- **Outcome:** The ORM client's README has a section on the callback form of `updateAll` and `updateAndCount` with every statement in it checked against the code and the tests: the three kinds of value, what the types reject, the limits of the enum check, the database error for a read of a field in a variant's own table, and assignment order on MySQL and MariaDB. The `api.txt` files are regenerated, and the text for the pull request's "API changes" section is written into the dispatch report.
- **Builds on:** Dispatches 2 and 3.
- **Hands to:** A branch that meets the slice's done conditions and is ready for the slice review and the pull request.
- **Focus:** `packages/3-extensions/sql-orm-client/README.md`; `pnpm api:update` and `pnpm api:check`; the `doc-review` skill on the new section before the dispatch reports done. No source change.
- **Gates:** `pnpm api:check`; the docs link check CI runs; `pnpm check:upgrade-coverage --mode pr --prev $(git rev-parse worktree/orm-update-expressions) --head HEAD`.

## Hand-off check

- Linear order: each dispatch builds on the one before it; dispatch 4 also reads dispatch 3's results.
- Done conditions of the slice spec: the four-database run is dispatch 3; the negative type tests, the `buildAst` unit test (removed in the operator's review, with the rule it tested), the order unit test and "no existing type test changes" are dispatch 2; the "API changes" text is dispatch 4 and the upgrade instructions are dispatch 1; the line budget is checked by the orchestrator after every dispatch.
