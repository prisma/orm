# Review spec for prisma/orm#31239 (inferred)

> Constructed by the reviewer, not the author. Sources: PR #31239 title and body; issue #31238; the diff `origin/v7...refs/review/pr-31239` (head fd933b31f6, a clean merge of `v7`). No in-repo spec exists.

## Intent

On Prisma 7 with a driver adapter (local executor), a failed query in `$transaction([...])` rejects with a `PrismaClientKnownRequestError` whose `batchRequestIdx` is the failed query's position, as Prisma 6 and the remote executor (Accelerate) already do.

## Functional requirements

1. Multi-plan batches: an interpreter `UserFacingError` for query `i` becomes a known error with `batchRequestIdx: i`. Queries skipped after it share the same error object and index.
2. Compacted `findUniqueOrThrow` batches: a missing record at position `i` gets `batchRequestIdx: i`.
3. `meta` of that error is resolved against the failed query's model (P2002 `table` mapped to a model and removed).
4. `$transaction([...])` rejects with the failed query's error even when a skipped query rejects first (for example through a query extension).

## Non-goals

- One-element `$transaction` (runs through `request()`, no batch).
- Changing `RemoteExecutor` behaviour.
- Errors that are not `UserFacingError` (they keep no index).

## Constraints

- Commit or rollback runs before errors are rewritten; a successful batch is returned unchanged.
- Must not interact with batch plan caching (#30581, #31025).

## Acceptance criteria

- AC1: Failed middle query in `$transaction` on local executor: `batchRequestIdx === 1`, message names the failed call.
- AC2: Compacted `findUniqueOrThrow` batch with a missing record: `batchRequestIdx` is that record's position.
- AC3: `$transaction` rejects with the failed query's error when a skipped query rejects first.
- AC4: Skipped queries carry the failed query's `meta.modelName`.
- AC5: Tests fail on `v7` without the change.

## Risks

- Behaviour change for interactive-transaction automatic batches and non-transaction `findUnique` batches: errors gain an index and skipped queries' `meta.modelName` becomes the failed query's model.
