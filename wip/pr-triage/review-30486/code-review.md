# Code review: prisma/orm#30486

Range: `origin/main` 7703944428 `...` 3f4a4a9397. Reviewed by reading only; nothing from the fork was run. CI was pending at review time (Build, DCO, semgrep passed).

## Summary

The type rule that made every refined to-one include `| null` is replaced by one that reads the refinement's filter and paging facts. The fix targets the cause, the code is small and follows ADR 265's patterns, and the tests would fail on main. It is unsound in a few named cases (see `system-design-review.md`), and the API compatibility job will very likely fail on unrecorded example errors.

## What looks solid

- Root cause fixed in one place: `RefinedIncludeRelationValue` gains `CanExcludeRow` (branch `packages/3-extensions/sql-orm-client/src/collection-internal-types.ts` 128–159).
- `Paged` copies the `Filtered`/`Ordered` pattern exactly (branch `src/collection-types.ts` 25–27, 56–57); `#cloneSelf<HasPaging>` mirrors `#cloneSelf<HasWhere>`.
- The no-op `cursor()` path uses `blindCast` with a reason, as the cast rule asks (branch `src/collection.ts` 1335–1340), matching `where()`'s no-filter path.
- CodeRabbit's "fragments drop paging" finding was fixed in a9a9935 with `PagedFacts`/`KeepPaging`/`WithPaging` (branch `src/fragments.ts` 125–134, 157–158, 210–217) and a test.
- Upgrade declaration `changes: []` is the documented form (`upgrade-instructions/README.md` 17).

## Findings

### F01 — API compatibility will likely fail: last release's example type tests are not recorded (must fix)

- Location: `examples/last-release-errors.json` (not touched); `scripts/public-api/api-examples.mjs` 1–21.
- Issue: CI type-checks each example app as it was at the last release (8.0.0-rc.25), type tests included, against this build. At tag `v8.0.0-rc.25`, `examples/prisma-8-demo/test/fixtures/declaration-consumer.ts` lines 74, 77, 115, 205 and `test/collection-chaining.types.test-d.ts` 38–40 assert exactly the types this pull request changes (the branch edits the same assertions). The demo's tsconfig includes `test/**/*.ts`. An unrecorded error fails the run.
- Suggestion: once the "API compatibility" job reports, add one record per error with `"kind": "allowed"` and a reason (narrower return type / non-null include; no user code breaks). Confirm on CI rather than locally.

### F02 — Unsound non-null in known cases, and the reference doc does not say so (should fix; needs maintainer acceptance)

- Location: branch `src/collection-internal-types.ts` 133–137; `docs/reference/model-and-result-types.md` 179.
- Issue: the predicate treats "no `hasWhere`/`hasPaging` in the type" as "cannot drop the row". Where a filter is applied but not recorded, the type is non-null and the runtime returns `null`, which main did not allow: a conditional refinement (pinned by branch `test/model-types.test-d.ts` 269–279), pgvector's `<field>_nearest(v, maxDistance)` used through `using` (declares `filters: false` but filters; `packages/3-extensions/pgvector/src/core/nearest-collection-method.ts` 33–38, 81–83), and user helpers typed without the fact. Cannot be fixed within ADR 265's intersection design.
- Suggestion: maintainer explicitly accepts the trade-off; the reference doc sentence adds that the rule reads the refinement's type, so a filter the type does not record (a conditional, a contributed method that declares no filter) gives a non-null type although the row can be missing. Rename the conditional test so it reads as a known limit, not a feature.

### F03 — Docs that teach the facts are now incomplete (should fix)

- Location: branch `src/collection.ts` 592 (`with()` doc says "filter and order"); `skills/prisma-8/references/queries-postgres.md` 406 (teaches `Filtered` and `Ordered` only); ADR 265 method table and public-name list.
- Suggestion: add "and paging" to the `with()` comment; add `Paged<C>` to the skill paragraph. ADR 265 stays as is per the maintainer; record the new fact in an amending ADR or a maintainer follow-up.

### F04 — No test that a fact survives a later `select` (should fix)

- Location: branch `test/model-types.test-d.ts` 252–267.
- Issue: the common real refinement is `r.select(...).limit(1)` or `r.offset(1).select(...)`. `select` rebuilds the collection type from an inferred state `S` (main `src/collection.ts` 1049–1066). By reading I expect `S` to carry `hasPaging`, as it carries `hasWhere`, but no test holds it.
- Suggestion: add `reviewer.offset(1).select('id')` and `reviewer.where({ id: 1 }).select('id')` cases expecting `| null`.

### F05 — `FragmentFacts.hasPaging` is optional while the other two facts are required (nit)

- Location: branch `src/fragments.ts` 108–112.
- Issue: inconsistent with `hasWhere`/`hasOrderBy` and with the repository rule that internal input types use required keys typed `| undefined`. Works, because a missing key never `extends true`.
- Suggestion: make it required (`boolean`) and set it in the literal facts, or leave as is with no change in behaviour.

### F06 — Extension audience gets `changes: []` although exact-type assertions change (nit)

- Location: `upgrade-instructions/pending/refined-to-one-include-nullability/extension/instructions.md`.
- Issue: no code stops compiling, but 16 exact-type assertions in this repository had to change; extension authors with `toEqualTypeOf` tests will see the same. The maintainer judged no note needed; the coverage check accepts it.
- Suggestion: optional one-line note that `limit`, `offset` and `cursor` now return `Paged<C>`.

## Deferred (out of scope)

- A sound way to express "known not filtered" would change ADR 265's fact design for every consumer; not this pull request.
- pgvector `_nearest` declaring a conditional filter as `filters: false` predates this change.

## Already addressed

| Finding | Fixed in |
| --- | --- |
| CodeRabbit: client fragments drop paging, so a paging fragment gave a non-null include | a9a9935 |

## Acceptance-criteria verification

Do the tests fail without the change? Read against main: the select-only (branch test 238–243), orderBy-only (245–250), conditional (271–279), prepared terminal (`{ id: number } } | null`, 336–338), fragment `ordered!.post` not-nullable (`test/declared-fields-fragment.types.test-d.ts` 128–137) and demo `firstWithUserEmail` assertions all fail on main, where every refined to-one is `| null`. The paging assertions pass on main too; they guard the new rule. The `Paged<...>` equality edits fail on main because `Paged` does not exist. Type tests run under vitest typecheck (`packages/3-extensions/sql-orm-client/vitest.config.ts` 10–12). Test names omit "should"; whole-type assertions are used.

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 select-only non-null | **PASS** | Rule at branch `collection-internal-types.ts` 154–155; test 238–243 asserts equality with the non-null `Shape`. |
| AC2 orderBy-only non-null | **PASS** | Test 245–250 asserts `Scalars<User>` exactly. |
| AC3 where/variant nullable | **PASS** | Existing test 231–236 (`where`); `variant` sets `hasWhere` through `WithWhereState` (main `collection.ts` 650–669). No refinement test for `variant`, but no change there. |
| AC4 limit/offset/cursor nullable | **WEAK** | Test 252–267 covers each alone; not after a later `select` (F04). |
| AC5 paging fragment | **PASS** | `declared-fields-fragment.types.test-d.ts` 128–137 asserts both directions. |
| AC6 CI green | **NOT VERIFIED** | CI pending; F01 predicts an API compatibility failure. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 4 | AC1, AC2, AC3, AC5 |
| WEAK | 1 | AC4 |
| NOT VERIFIED | 1 | AC6 |
