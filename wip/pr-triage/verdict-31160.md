# 31160 — fix(client-engine-runtime): deduplicate values in IN lists (v7, utsxvrai)

**What it changes.** When the query interpreter renders an `IN` list (`parameterTuple`), it now drops repeated values with a `Set`, except when the argument is tuple-typed (composite keys). Chunking counts the deduplicated values. Insert row lists (`parameterTupleList`) are untouched.

**Safety.** Only `render-query.ts` and its unit test. Clean.

**Checks.**
1. #31122 is open, filed by someone else, and matches (to-one include binds the same key 50 times). It duplicates the older #29478.
2. Bug is in v7: `pairFragmentsWithParams` passes the list through as is (`origin/v7:packages/client-engine-runtime/src/interpreter/render-query.ts`, `case 'parameterTuple'`).
3. Right layer: every `IN` list goes through this one function, for all adapters.
4. The new tests would fail without the change. Not executed; needs CI.
6. No other v7 path renders `IN` lists. Prisma 8 is separate (#31171 on main).
7. Strict equality only. Distinct `Date` and `Decimal` objects are kept apart, so nothing is merged that might differ. `bigint` compares by value in a `Set`, which is exact.

One claim I could not check: that the query compiler (in prisma-engines) emits `parameterTuple` only for `IN`/`NOT IN`. If it emits it anywhere positional, deduplication would be wrong there. Worth one look in the compiler during review.

**Mechanical.** DCO passes. CI never approved.

**Overlap.** #29544 does the same in the same place. On 2026-11-19 we told that contributor we want it and asked for DCO; they have not replied in 11 days. #29544 deduplicates tuple-typed lists too: a composite key list like `[1,2,1,3]` becomes `[1,2,3]`, and `renderTemplateSql` then throws "Malformed query template" because 3 is not a multiple of 2. This pull request avoids that and is signed off, so it is the better one. Land this and close #29544 with thanks and credit.

**Verdict: Approve CI and review.** Sound, small, waiting on us since 2026-11-21.
