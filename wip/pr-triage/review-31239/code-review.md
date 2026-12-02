# Code review: prisma/orm#31239

## Summary

Correct, small fix that sets `batchRequestIdx` on interpreter errors in both batch branches of `ClientEngine.requestBatch`. No must-fix defects. Two should-fix test gaps and three nits.

## What looks solid

- Rewriting happens after commit or rollback and only when `rollback` is true (head ClientEngine.ts:652-673), so successful batches and rollback behaviour are untouched.
- The `Map` keyed by error identity gives skipped queries the same object and the failed query's index; `results[i]` corresponds to query `i` because results are pushed in order (v7 ClientEngine.ts:620-633).
- The compacted branch now returns the error as the batch result instead of wrapping it in `data` (v7 ClientEngine.ts:681), so `RequestHandler` handles it at RequestHandler.ts:97 rather than relying on `unpack` passing the instance through.
- DCO: 2e84f3e881 is signed off by its author (Jason Kuhrt, matching email); the merge fd933b31f6 is signed off by willbot and Will Madden.

## Findings

- F01 (should fix). Location: packages/client/tests/functional/issues/14373-batch-tx-error/tests.ts, test "reports the index of a record not found in a batch of findUniqueOrThrow". Issue: inside `$transaction` it passes whether the compiler compacts the batch or runs it as multi plans, so the compacted branch change (head ClientEngine.ts:708-713) may be untested. Suggestion: add a `Promise.all` of `findUniqueOrThrow` outside a transaction (known to compact, see batch-find-unique tests) asserting `batchRequestIdx`, or assert the single compacted query via a query log.
- F02 (should fix). Location: same file. Issue: the PR changes errors in interactive-transaction automatic batches (skipped queries now carry the failed query's `meta.modelName` and index) with no test. Suggestion: one test with `Promise.all([tx.user.update(<missing>), tx.post.findMany()])` inside `$transaction(async tx => ...)` asserting both errors.
- F03 (nit). Location: head ClientEngine.ts:327-338. Issue: duplicates the `UserFacingError` branch of `#transformRequestError`. Suggestion: give `#transformRequestError` optional `batchIndex` and `modelName`.
- F04 (nit). Location: tests 2 and 3. Issue: fixed emails created with no cleanup; a retried test fails in setup with P2002. Suggestion: `deleteMany` first or `upsert`.
- F05 (nit). Location: head ClientEngine.ts:666. Issue: errors that are not `UserFacingError` (for example transaction errors such as P2028) still carry no index, so `waitForBatch` rejects with the first one. Acceptable scope; worth a line in the PR body.

## Deferred

- `RemoteExecutor` raw rethrow may expose `meta.table` for skipped queries: pre-existing, other path.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 | PASS | Test "reports the index of the failed query" asserts code, `batchRequestIdx` 1 and the `update()` message. |
| AC2 | WEAK | Asserts index 1 but not that the compacted branch ran (F01). |
| AC3 | PASS | Extension test delays the `create` until `findMany` rejects; asserts the `create` error and `seen` order. On v7 the `findMany` error (no index) would reject the transaction. |
| AC4 | PASS | Asserts `Post` query sees `modelName: 'User'`; local executor only, as stated. |
| AC5 | PASS (by reading) | All four assert `batchRequestIdx === 1` or the skipped model, which v7 leaves `undefined` or `'Post'` on the local executor. Tests 1 and 3 already pass on v7 with the remote executor; that is parity, not a gap. |
