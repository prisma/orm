# A relation's `update` and `updateAll` take a callback — Dispatch plan

**Slice spec:** [`spec.md`](./spec.md)
**Spike:** [`2026-12-01-nested-update-callback.md`](../../spikes/2026-12-01-nested-update-callback.md)
**Linear:** none, by the operator's choice.
**Parent:** slice 4 at `7203ec41c55a4` (pull request #31299) until it merges, then `origin/main`. The diff of this slice is measured against `7203ec41c55a4`.

## Line budget

The operator accepts at most 1,000 changed hand-written lines in the pull request. The project plan estimates 500 and the slice spec 560. After every dispatch the orchestrator measures the diff against `7203ec41c55a4`, leaving out `projects/` and the generated `api.txt` files. If the running total plus the estimates of the remaining dispatches exceeds 1,000, work stops and the operator decides before more is written.

| Dispatch | Estimate (changed lines) |
|---|---|
| 1 | 350 — source 100, type tests 130, unit tests 120 |
| 2 | 150 — integration tests |
| 3 | 60 — README and skill reference 40, upgrade instructions and API record 20 |

## Standing rules

Every dispatch:

- writes its tests before the implementation;
- follows `CLAUDE.md`: no code comments, no `any`, no bare `as` in production code, `pnpm` only, no change under `packages/1-framework`, no branch on the target;
- works only inside this worktree, commits on this branch with explicit staging and sign-off, and runs no destructive git command (F5);
- changes nothing in `collection.ts` (slice 5) and adds no subquery for a variant's table (slice 7);
- writes no guard, helper, test or README caveat for an input no supported call produces (F49). Before a brief or a review asks for one, it names the call that reaches it;
- runs `pnpm build` from the root after changing an exported type and before checking another package (F24).

Implementers run on Opus at medium effort and the reviewer on Opus at high effort, as [`drive/calibration/model-tier.md`](../../../../drive/calibration/model-tier.md) requires. A reviewer of a dispatch that changes what SQL is sent runs the code on a database and does not pass it by reading (F34).

## Dispatches

### Dispatch 1: the callback form in the ORM client package

- **Outcome:** Inside a relation callback, `update` and `updateAll` accept a callback with the signature in the slice spec, also after `variant(v)` with and without `where`. On a relation the record holds the key for, the object form no longer accepts a function. Type tests cover every accepted and rejected case in the spec's "Slice-specific done conditions" and "Pre-investigated edge cases" that names a compile result. Unit tests show the `UPDATE` of a nested `updateAll` and a nested `update` with a callback for a one-to-many relation, a relation the record holds the key for and a many-to-many relation: SQL for a returned expression, a bound parameter for a plain value, assignments in the returned order with update defaults after them, no statement for `() => ({})`, `ORM.ARGUMENT_INVALID` for the parent link set by an expression, and the rejected promise for an error thrown in the callback.
- **Builds on:** The slice spec's "Chosen design" and the spike's measurements and diff. Slice 4's `ExactUpdateValues`, `ScalarUpdateValues` and `updateAst`.
- **Hands to:** The feature, complete inside the package and tested against the mock runtime, for dispatch 2 to run on real databases and dispatch 3 to document.
- **Focus:** `types.ts`, `relation-mutator.ts`, `statement-graph/nested-mutations.ts` in `packages/3-extensions/sql-orm-client/src`. No existing type test changes. The spike's diff is a starting point that was measured to work, not a text to copy: the implementer may name and place things differently when every measured result stays.
- **Gates:** `pnpm build`; `pnpm typecheck --continue` with no `error TS` outside the known failure of `prisma7-adoption#typecheck`; `pnpm --filter @internal/sql-orm-client test` and `test --coverage`; `pnpm --filter @internal/sql-orm-client lint`; `pnpm lint:deps`; `pnpm lint:ratchets`.

### Dispatch 2: the nested callback on four databases

- **Outcome:** Integration tests run a nested `updateAll` and a nested `update` with a callback that returns a plain value, a column copy and `fns.raw`, on Postgres and SQLite (`test/integration/test/sql-orm-client/`) and on MySQL and MariaDB (`packages/3-targets/mysql/3-live-tests/test/suites/orm-writes.ts`). On each database one test has the shape of the third call under "At a glance" in the project spec. Each test asserts the whole result with an explicit `select` and that one `UPDATE` carried the assignments. The MySQL and MariaDB run also settles the edge case the spike left open: a nested callback that sets a key column of the related model by an expression.
- **Builds on:** Dispatch 1's feature.
- **Hands to:** Evidence that every adapter runs the statements, which the README text in dispatch 3 states.
- **Focus:** Tests only, unless a database shows a defect. A defect in the ORM client is fixed there with a unit test; a defect in an adapter, or a result that contradicts the slice spec, stops the dispatch and goes to the operator. The orchestrator starts the containers (`docker compose up -d --wait mysql mariadb`) and passes `MYSQL_URL` and `MARIADB_URL` to the dispatch.
- **Gates:** the new and changed integration test files pass; the MySQL live-test suite passes against both containers; `pnpm typecheck --continue` as above; lint for each touched package.

### Dispatch 3: README, skill reference, upgrade declaration and the public API record

- **Outcome:** The ORM client's README describes the nested callback as the slice spec's "README and the skill reference" section lists, with every statement checked against the code and the tests of dispatches 1 and 2, and no longer says that nested writes take the object form only. The sentence in `skills/prisma-8/references/queries-postgres.md` is corrected. `upgrade-instructions/pending/` has a declaration for this pull request, written with the `record-upgrade-instructions` skill. The `api.txt` files are regenerated, with a break record if `pnpm api:check` asks for one. The text for the pull request's "API changes" section is in the dispatch report.
- **Builds on:** Dispatches 1 and 2.
- **Hands to:** A branch that meets the slice's done conditions except the final full integration run, ready for the slice review.
- **Focus:** `packages/3-extensions/sql-orm-client/README.md`, the skill reference, `upgrade-instructions/pending/<name>/`, `pnpm api:update`. The `doc-review` skill runs on the changed README text before the dispatch reports done. No source change.
- **Gates:** `pnpm api:check`; `pnpm lint:docs` and the docs link check CI runs; `pnpm check:upgrade-coverage --mode pr --prev 7203ec41c55a4 --head HEAD` (F36: the base of a stacked pull request, not `origin/main`).

## After the last dispatch

- The integration test files in `test/integration/test/sql-orm-client/` that run a nested `update` or `updateAll`, and the MySQL live tests, are run on the last commit that changes code, and the orchestrator reads the result before the slice is called done. The whole integration suite is not run locally (`.agents/rules/running-tests.mdc`; confirmed by the operator on 2026-12-02) and runs in the merge queue (F44).
- The slice review (`drive-code-review`) runs on the whole diff.
- The pull request opens only after #31299 has merged and this branch is rebased with `git fetch` and `git rebase --onto origin/main 7203ec41c55a4`. The rebase happened after dispatch 1, on 2026-12-02; dispatches 2 and 3 ran on the rebased branch with `--prev` set to `origin/main`.

## Hand-off check

- Linear order: each dispatch builds on the one before it; dispatch 3 also reads dispatch 2's results.
- Done conditions of the slice spec: the four-database run is dispatch 2; the negative type tests, the variant type test, the unit tests and "no existing type test changes" are dispatch 1; the "API changes" text is dispatch 3; the integration run described under "After the last dispatch" and the line budget are the orchestrator's.
- Between dispatches the application is never broken: after dispatch 1 the callback form works and is undocumented; the README still says nested writes take the object form only until dispatch 3, and no release happens between the two.
