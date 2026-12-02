# 31205 — fix(client): bound batch query plan cache by bytes (v7, draarivpatel-ui)

**What it changes.** The batch query plan cache (`QueryPlanCache.#batchCache`, up to 1000 entries) gets a second limit: an estimated size per entry (`JSON.stringify(response).length`), evicting oldest entries above 64 MiB in total and never storing an entry bigger than that.

**Safety.** `query-plan-cache.ts` and its unit test. Clean.

**Checks.**
1. #30487 is open, filed by someone else, with several confirmations. The original report is varied `upsert` batches (~10 MB per entry); later comments are `createMany` batches.
2. Bug is in v7: `setBatch` bounds by entry count only.
3. Right layer for a memory bound.
4. The byte-limit tests would fail without the change. Not executed; needs CI.
6. The single-query cache keeps its count limit, and already skips `createMany`.
7. Not applicable.

**Direction: unclear, needs Will.** On 2026-11-19 our team account closed #29785, another cache-bounding approach, with: "The batch plan cache is already limited by its number of entries; the memory comes from a few very large plans. #30581 stops caching those, which fixes the measured cause without changing what `queryPlanCacheMaxSize` means." #30581 (stop caching batches that contain `createMany`) was accepted. But the original report in #30487 has no `createMany`: its batches are hundreds of `upsert`s whose shape varies, so #30581 does not fix it. This pull request does, without changing what `queryPlanCacheMaxSize` means. The cost: every cache miss runs `JSON.stringify` over a plan that can be many megabytes. The issue's other suggestion, not caching batches above some number of queries, is cheaper.

**Mechanical.** DCO passes. CI never approved.

**Verdict: Blocked on us** (Will: do we bound the batch cache by size in addition to #30581, or stop caching large batches, or leave the upsert case). Waiting on us since 2026-11-24.

**Related.** #30581 (same issue, complementary, different file).
