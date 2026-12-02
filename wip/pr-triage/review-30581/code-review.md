# Code review: prisma/orm#30581

## Summary

Moves the createMany/createManyAndReturn cache exclusion into `isCacheableQuery` and applies it to batches. Correct and small; it has no test.

## What looks solid

- Single path behaviour unchanged: `isCacheableQuery` returns the same expression the inline check did (v7 `ClientEngine.ts:493`).
- Batch path still compiles uncached batches the same way as a cache miss (`:575`), so the only effect is no read or write of the cache.
- Merge resolution (9bcb058999) keeps both rules: `!queries.some(isRawQuery) && queries.every(isCacheableQuery)`. A batch is cached only if it has no raw query and no createMany. Correct. The v7 comment about raw queries is kept and still accurate.
- Branch contains current origin/v7 (7b02b628c4).
- DCO: c2986c1e81 has `Signed-off-by: luisopine <luis@tryopine.com>`, matching its author. The merge commit has the bot and Will sign-offs. The DCO check passes.

## Findings

- F01 (should fix): no test. Location: whole PR. A test should run `$transaction([deleteMany, createMany])` twice with different row counts and assert no batch entry is stored, for example with `vi.spyOn(QueryPlanCache.prototype, 'setBatch')` or by asserting the debug line. Without it, a later refactor can drop the rule silently. Follow #31025's functional-test layout.
- F02 (nit): `isCacheableQuery` returns true for raw queries, which a batch never caches. A comment or name such as `isRowCountIndependent` would read truer. Not required.
- F03 (nit): the commit carries a `Co-Authored-By: Claude` trailer and the body a "Generated with Claude Code" line. Allowed for a contributor; no effect.

## Deferred (out of scope)

- D01: other variable-length object arrays (nested createMany, `create: [...]`, `connect: [...]`, `OR: [...]`) grow keys and plans in both paths. Needs a cache or parameterizer design change, not this bug fix.
- D02: cache bounded by entry count, not memory (`query-plan-cache.ts:11`, `:65`). Same reason.

## Already addressed

None (first round).

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 batch with createMany not cached | NOT VERIFIED | Code satisfies it by reading (`requestBatch`, merged line `isCacheable = ... && queries.every(isCacheableQuery)`); no test. |
| AC2 other batches still cached | PASS by reading, NOT VERIFIED by test | Condition true when no raw and no createMany. |
| AC3 raw batch still not cached | PASS by reading | Kept in the merge unchanged. |
| AC4 a test proves AC1 | FAIL | No test added. |

CI: only DCO and job detection have run; the test jobs are pending (fork workflow approval).
