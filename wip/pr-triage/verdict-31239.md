# 31239 — fix(client): report the failed query's index in a batch on driver adapters (v7, jasonkuhrt)

**What it changes.** On driver adapters, a failed query in `$transaction([...])` now rejects with a `PrismaClientKnownRequestError` that carries `batchRequestIdx`, as it does through Accelerate's `RemoteExecutor` and did in Prisma 6. `ClientEngine.requestBatch` wraps each interpreter error in its results with the index and the query's model; the `meta` resolution moves from `RequestHandler` into a shared `utils/resolveErrorMeta.ts` unchanged. Compacted `findUniqueOrThrow` batches also get a per-query index.

**Safety.** Client runtime source and a functional test with a new `Post` model. The body says an AI agent wrote it for the author; that is a disclosure, not text aimed at the reviewer. Clean. Author has read permission (not team).

**Checks.**
1. #31238 is open, filed by the same author, with a table comparing Prisma 6, `RemoteExecutor` and driver adapters.
2. Bug is in v7: the `'multi'` branch of `requestBatch` pushes the thrown error into the results as is, and the local executor's errors carry no index, while `RequestHandler` relies on `batchRequestIdx` (`isMismatchingBatchIndex`, `origin/v7:packages/client/src/runtime/RequestHandler.ts:363`).
3. Right layer.
4. Four functional tests; the body reports each failing on v7. Not executed; needs CI with databases.
6. Both branches of `requestBatch` are covered; `request()` has no batch; `RemoteExecutor` already sets the index.
7. Not applicable.

**Review notes.** `meta` is now resolved twice for the failed query (engine, then `RequestHandler`). I checked it is harmless: after the first pass `table` is gone, so the second pass keeps the existing `modelName`. Behaviour seen by callers changes in one place: skipped queries now get the failed query's `meta.modelName`. That matches Prisma 6. Medium-sized review in the batch error path.

**Mechanical.** DCO passes. CI never approved.

**Overlap.** #30581 also edits `requestBatch` in `ClientEngine.ts` (merge conflict risk, not the same fix).

**Verdict: Approve CI and review.** Waiting on us since 2026-11-27.
