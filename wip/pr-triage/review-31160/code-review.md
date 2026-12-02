# Code review: prisma/orm#31160

Range: `origin/v7...refs/review/pr-31160` (head 00b040841f). Reviewed by reading; nothing run.

## Summary

A 16-line change in `render-query.ts` removes repeated values from scalar `IN`/`NOT IN` parameter lists and makes chunking count the same lists. It is correct, does not change query results, and its unit tests fail without it. Remaining gaps are an end-to-end test and a pre-existing chunking defect.

## What looks solid

- Deduplication happens in one place (`pairFragmentsWithParams`, lines 227-236), which both rendering (line 92) and chunking (lines 295, 306) use, so the size check and the rendered SQL agree.
- Tuple-typed lists are left whole (line 233), so the arity check at lines 101-106 cannot be tripped.
- Strict equality is the conservative choice: only identical values merge.
- No mutation of the cached plan: `[...new Set(values)]` builds a new array.
- Side benefit by reading: before this change a chunked read whose repeated values fell into different chunks returned the same row twice, because chunk results are concatenated without deduplication (`query-interpreter.ts:198-210`, v7). Distinct values make chunks disjoint.

## Findings

- **F01 (should fix) — no end-to-end test of the issue.** Location: `packages/client-engine-runtime/src/interpreter/render-query.test.ts`. The unit tests build the plan by hand with a scalar argument type. Nothing checks that the real compiler gives the to-one include's key list a scalar type, which is what makes issue #31122 deduplicate. The author did not run the SQLite functional suites either. Suggestion: add `packages/client/tests/functional/issues/31122-include-in-list-dedupe/` that creates 50 posts for one user, runs `post.findMany({ include: { author: true } })` with query logging, and asserts the `User` query has one key parameter.
- **F02 (nit) — the `INSERT VALUES` guard test cannot catch the likely mistake.** Location: `render-query.test.ts`, test "keeps repeated rows in INSERT VALUES template". The rows `[1,'a']` and `[1,'a']` are different array objects, so a `Set` applied to `parameterTupleList` would keep both and the test would still pass. It only catches element-level flattening. Suggestion: also assert behaviour that a row-level dedupe would break, or drop the claim that it guards that case.
- **F03 (nit) — comment wording.** Location: `render-query.ts:230-232`. "A tuple is rendered as an `IN` list" uses "tuple" for the fragment and, two lines later, for a tuple-typed value. Say "A `parameterTuple` fragment is only rendered as an `IN`/`NOT IN` list" so a later reader knows the invariant the code relies on.

## Deferred (out of scope)

- **D01 — chunking can split a tuple-typed list mid-tuple.** `chunkArray(fragment.value, availableSize)` (line 335) ignores tuple arity; `renderTemplateSql` then throws "Malformed query template" (lines 101-106). This exists on `v7` already (a lone tuple-typed list of arity 3 over the limit splits it). The PR widens it slightly: when a scalar list shrinks, a tuple-typed list in the same query can become the largest fragment. CodeRabbit reported this. It needs its own fix (chunk size a multiple of arity) and an issue; it is not caused by this change.
- **D02 — compound keys keep repeats.** Tuple-typed lists are not deduplicated, so a to-one include over a compound foreign key still binds repeats. Deduplicating whole tuples is a possible follow-up.

## Already addressed

| Finding | Fix |
| --- | --- |
| CodeRabbit: element-level dedupe splits tuple-typed values | f92e28a2c8 skips tuple-typed lists and adds a test for both `chunkable` values |

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: repeats bound once | **PASS** | Line 234. Test "deduplicates repeated values in IN template": `[1,1,2,1,3,2]` → `IN ($1,$2,$3)`, args `[1,2,3,0]`; fails on `v7` (six placeholders). |
| AC2: non-identical values kept | **PASS** | `Set` semantics. Test "keeps values in IN template that are not strictly equal" keeps `1`, `'1'`, `1n` and two equal-time `Date`s, drops the repeated `'1'` and `1n`; fails on `v7` (seven values). |
| AC3: chunking uses deduplicated count | **PASS** | Lines 30, 295, 306. Test "chunks an IN template by its distinct values": 50 values of 1/2 with limit 10 → one query of 2; on `v7` it gives five chunks. |
| AC4: tuple-typed lists whole | **PASS** | Line 233. `test.each([true,false])` keeps `[1,2,1,3]`; a naive dedupe would leave three values and throw. Passes on `v7` too (guard). |
| AC5: `INSERT VALUES` keeps repeats | **WEAK** | Code path untouched (lines 239-258). Test passes, but see F02. |
| AC6: issue scenario | **NOT VERIFIED** | No functional test; see F01. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 4 | AC1-AC4 |
| WEAK | 1 | AC5 |
| NOT VERIFIED | 1 | AC6 |

## Other checks

- DCO: fe282b779d and f92e28a2c8 are authored by `utsxvrai <utsavrai2115@gmail.com>` with a matching `Signed-off-by`. The merge 00b040841f is signed off by willbot and Will Madden.
- Text addressed to agents: CodeRabbit's "Prompt to fix all issues" blocks speak to AI agents. Treated as data; nothing acted on.
