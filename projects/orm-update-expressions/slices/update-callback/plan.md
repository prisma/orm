# Single-row `update` takes a callback — Dispatch plan

**Slice spec:** [`spec.md`](./spec.md)
**Linear:** none, by the operator's choice.
**Parent:** slice 4 (pull request #31299) at commit `7203ec41c55a4` until it merges, then `origin/main`. The diff of this slice is measured against `7203ec41c55a4`.

## Line budget

The operator accepts at most 1,000 changed hand-written lines in the pull request. The project plan estimates 450; the estimate after the spike is 620. After every dispatch the orchestrator measures `git diff --shortstat 7203ec41c55a4 -- . ':!projects' ':!**/api.txt'`. If the running total plus the estimates of the remaining dispatches exceeds 1,000, work stops and the operator decides.

| Dispatch | Estimate (changed lines) |
|---|---|
| 1 | 350 — source 55, type tests 130, unit tests 155, port tests 10 |
| 2 | 170 — integration tests 80, live tests 90 |
| 3 | 100 — README 40, skill reference 10, upgrade instructions 45, API break record 5 |

## Dispatches

Every dispatch writes its tests before the implementation, follows the repository rules in `CLAUDE.md` (no code comments, no `any`, no bare `as` in production code, `pnpm` only, no change under `packages/1-framework`), works only inside this worktree, and commits its work on this branch with explicit staging and sign-off. Implementers run on Opus at medium effort and the reviewer on Opus at high effort, as `drive/calibration/model-tier.md` requires.

### Dispatch 1: the callback form of `update` in the ORM client package

- **Outcome:** `Collection.update` accepts a callback with the signature in the slice spec. `MutationUpdateValues` is exported. Type tests cover the accepted cases (scalar values, a relation callback beside them and alone, the mutator's type equal to the object form's, the return type equal to the object form's with `select` and `include`) and every rejected case the spec lists under "Slice-specific done conditions". Unit tests against the mock runtime show the statements for: a plain value, a column copy and `fns.raw` in one call with and without `RETURNING`; a relation callback beside an expression; the empty result behaving as `update({})`; `ORM.CAPABILITY_MISSING` for a key column set by an expression without `RETURNING`; `ORM.ARGUMENT_INVALID` for a foreign key set by an expression beside a callback on its relation; and a rejection with the callback's own error, with no statement sent. The four port-test lines that read a field from `Parameters<…['update']>[0]` use `MutationUpdateInput`. The repo-wide typecheck has no new error.
- **Builds on:** Slice 4's `ScalarUpdateValues`, `ExactUpdateValues`, `#updateData` and `updateAst`; the spike's prototype diff, quoted in the brief.
- **Hands to:** The feature, complete inside the package and tested against the mock runtime, for dispatch 2 to run on real databases and dispatch 3 to document.
- **Focus:** `types.ts`, `collection.ts`, `exports/index.ts`, new test files beside `update-all-callback.test.ts` and `update-all-callback.types.test-d.ts`, and the three files under `test/integration/test/ports/engines/writes/nested_mutations/`. `ScalarUpdateValues` and `ExactUpdateValues` keep their names, parameters and meaning. `updateFirstGraph`, `nested-mutations.ts` and `relation-mutator.ts` are not edited; a need to edit one stops the dispatch. No existing type test changes.
- **Gates:** `pnpm build`; `pnpm typecheck --continue` with no `error TS` (the known failure of `prisma7-adoption#typecheck` is a download error, not a type error); `pnpm --filter @internal/sql-orm-client test` and `test --coverage`; `pnpm --filter @internal/sql-orm-client lint`; lint for `integration-tests`; `pnpm lint:deps`; `pnpm lint:ratchets`.

### Dispatch 2: the callback form of `update` on four databases

- **Outcome:** Integration tests run `update` with a callback that returns a plain value, a column copy and `fns.raw` in one call, on Postgres and SQLite (`test/integration/test/sql-orm-client/`) and on MySQL and MariaDB (`packages/3-targets/mysql/3-live-tests/test/suites/orm-writes.ts`). Each asserts the returned row whole with an explicit `select`, the statements sent, and the stored rows. One Postgres test runs a relation callback beside an expression. One MySQL and MariaDB test shows the refusal of a key column set by an expression, with no statement sent.
- **Builds on:** Dispatch 1's feature.
- **Hands to:** Evidence from every adapter, which the README text in dispatch 3 can state.
- **Focus:** Tests only, unless a database shows a defect; a defect is fixed in the ORM client with a unit test, and a defect in an adapter stops the dispatch and goes to the operator. The orchestrator starts the MySQL and MariaDB containers (`docker compose up -d --wait mysql mariadb`, approved by the operator) and passes `MYSQL_URL` and `MARIADB_URL` to the dispatch. The CI job that runs the MySQL live tests is named in the dispatch report.
- **Gates:** the new and changed integration test files pass; the MySQL live-test suite passes against both containers; `pnpm typecheck --continue` as above; lint for each touched package.

### Dispatch 3: README, skill reference, API record, upgrade instructions

- **Outcome:** The README section "Updating with expressions" and the skill reference describe the callback form of `update`, with every statement checked against the code and the tests. The `api.txt` files are regenerated and the break records are current. One upgrade-instructions fragment (`app` and `extension`) covers the second type parameter and the type read from `Parameters<…['update']>[0]`. The text for the pull request's "API changes" section is in the dispatch report.
- **Builds on:** Dispatches 1 and 2.
- **Hands to:** A branch that meets the slice's done conditions, ready for the slice review and the full integration run.
- **Focus:** `packages/3-extensions/sql-orm-client/README.md`; `skills/prisma-8/references/queries-postgres.md`; `pnpm api:update` and `pnpm api:check`; the `record-upgrade-instructions` skill; the `doc-review` skill on the changed text before the dispatch reports done. No source change.
- **Gates:** `pnpm api:check`; the docs link check CI runs; `pnpm check:upgrade-coverage --mode pr --prev 7203ec41c55a4 --head HEAD`; `pnpm lint:skills` if the skill reference is under its check.

## After the dispatches

- The integration files that cover the change are run on the final commit (the slice spec's done condition lists them), and the slice review is done. The whole integration suite is left to the merge queue, as the operator confirmed on 2026-12-02.
- The pull request waits until #31299 has merged and this branch is rebased with `git rebase --onto origin/main 7203ec41c55a4`. The state of #31152, #31153, #31119 and #31232 is checked again then.

## Hand-off check

- Linear order: each dispatch builds on the one before it.
- Done conditions of the slice spec: the four-database run, the relation callback on Postgres and the MySQL refusal are dispatch 2; the negative type tests and "no existing type test changes" are dispatch 1; the run of the integration files that cover the change and the line budget are the orchestrator's.
