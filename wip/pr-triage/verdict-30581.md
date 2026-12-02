# #30581 fix(client): do not cache batch query plans that contain createMany

Base `v7`, author `lpbonomi`, opened 2026-10-03, re-pushed signed off 2026-11-20.

**What it changes.** In `packages/client/src/runtime/core/engines/client/ClientEngine.ts`, moves the existing rule that `createMany` and `createManyAndReturn` plans are not cached into `isCacheableQuery`. It then also applies the rule to batches, so a `$transaction([...])` that contains one is compiled but not cached.

**Safety.** One source file. Nothing addressed to a reviewer.

**Checks.**
1. No issue is linked. The PR gives production numbers: each cached batch entry was about 13 MB, and the batch cache reached 2.4 to 3.6 GB per process.
2. Bug present: the single-query path skips caching these actions (`ClientEngine.ts:490-493` on `v7`), but the batch path (line 567) only skips raw queries. The batch key includes the size of the `data` array, so each row count adds a new entry.
3. Right layer: yes, and the rule is the same one the single-query path already uses.
4. No test. A unit test should show that a batch with a `createMany` is not cached and a plain batch still is.

**Conflict.** `v7` now has `const isCacheable = !queries.some(isRawQuery)` from #31025. The two conditions should be combined: no raw query and every query cacheable.

**Overlap.** #31205 limits the batch cache by bytes. That is a broader limit, and it does not replace this rule.

**Verdict: Approve CI and review.** Waiting on us since 2026-11-20. We told the author we would handle the rest.

**Next step.** Merge `v7` into the branch, combine the raw-query and `createMany` conditions, add the unit test, then approve CI.
