# System-design review: prisma/orm#31239

Range: `origin/v7...refs/review/pr-31239` (head fd933b31f6). Spec: `spec.md` (inferred). No `.drive/CODE-REVIEW.md` on `v7`.

## Problem and new guarantee

`batchRequestIdx` is the existing contract between the engine layer and the client: `waitForBatch` (packages/client/src/runtime/utils/waitForBatch.ts:58-68) picks the error whose index equals the request's position, and `RequestHandler.isMismatchingBatchIndex` (RequestHandler.ts:204, 363) rethrows other queries' errors without call-site context. On `v7`, `RemoteExecutor` sets the index (RemoteExecutor.ts:95), the local executor never does: `ClientEngine.requestBatch` pushes the thrown error as is (ClientEngine.ts:629, 632) and the compacted branch wraps a `UserFacingError` as data (ClientEngine.ts:680-681). So on driver adapters every query of a failed batch looks like its own cause; `waitForBatch` rejects with whichever rejection arrives first. Without extensions that is the failed query (results resolve in order), so the visible symptom is mostly the missing field; with a query extension that delays the failed query, the transaction reports a skipped query instead. The bug is real.

The new guarantee: the engine layer attaches the batch position to every interpreter failure in a batch, for both executors. This fixes the cause (the index is missing where the batch position is known), not a symptom.

## Subsystem fit

- The index is attached in `ClientEngine`, which owns the batch loop and knows each position. An alternative is to attach it in `LocalExecutor.execute`, which already receives `batchIndex` (LocalExecutor.ts:74), mirroring `RemoteExecutor`. That would not cover the compacted branch (`batchIndex: undefined`, ClientEngine.ts:683 on v7) and would rewrite the error before rollback; the chosen place is defensible.
- `resolveErrorMeta` moves from a private `RequestHandler` method to `runtime/utils/resolveErrorMeta.ts`, unchanged. This is needed, not incidental: once skipped queries carry a mismatching index, `RequestHandler` rethrows them raw (RequestHandler.ts:204-207) and would otherwise expose P2002's internal `meta.table` and no `modelName`. Resolving twice is idempotent (the second call sees no `table` and the existing `modelName` wins the spread).
- Dependency direction is fine: `engines/client` already imports from `runtime/utils`.
- No interaction with batch plan caching: the change is after execution; #30581 and #31025 only touch plan lookup (ClientEngine.ts:563-593 on head).

## Naming

`#indexBatchError` and `resolveErrorMeta` read clearly. `#indexBatchError` repeats the `UserFacingError` branch of `#transformRequestError` (ClientEngine.ts:308-314 on v7) with two additions; one function with an optional index would keep a single conversion.

## Behaviour beyond the issue

Interactive-transaction automatic batches and non-transaction `findUnique` batches also gain indexes, and in a multi batch the skipped queries' `meta.modelName` becomes the failed query's model. The PR states this. It matches what a user sees through `RemoteExecutor` and Prisma 6. No test covers the interactive-transaction case.

## Test strategy

Tests sit beside the existing #14373 test and run across all providers and both executors. They prove the property at the right level (public `$transaction` behaviour). Test 2 does not show whether the compacted branch or the multi branch ran.
