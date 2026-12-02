# System-design review: prisma/orm#29979

Range: `origin/v7...5aab413b27`. Spec: [spec.md](spec.md) (inferred). No `.drive/CODE-REVIEW.md` exists.

## Problem and the new guarantee

The query interpreter runs sibling subtrees with `Promise.all` (`packages/client-engine-runtime/src/interpreter/query-interpreter.ts:156`, `:165`, `:259`). On a pool that is concurrency; on a transaction, every call goes to one `pg.PoolClient`. pg@8 (8.22.0 `lib/client.js:714-716`) queues the second query itself and prints "Calling client.query() when the client is already executing a query is deprecated". So the bug is real in `v7`, and today it is a warning, not wrong results.

The pull request adds one guarantee to the adapter: a `PgQueryable` over a single connection hands at most one query to the driver at a time. The pool opts out.

## Fit

- The constraint belongs to the connection, so the adapter is the right owner. The interpreter's parallelism is a valid contract for a pool and for other drivers; serializing in the interpreter would slow every adapter for a pg-specific rule. The new interpreter test pins that contract. This follows aqrln's review on #29468.
- The lock is placed in the base `performIO`, around only the driver call. `queryRaw`'s user-defined type parser runs after the lock is released (`pg.ts:89-99` at head), so a parser that queries through the same queryable cannot deadlock.
- The shape mirrors what `v7` already does one layer up: the transaction manager's `#runSerialized` (`transaction-manager.ts:608-621` on v7) is the same resolve-only promise chain.

## Naming and typology

- `serializeQueries` names the behaviour, defaulting to `true` in the base class and overridden to `false` by `PrismaPgAdapter`. The default is the safe value, so a future single-connection subclass is serialized without opting in. Acceptable. A constructor argument would be more explicit than a field override, but the field is simple and local.
- `#performIO` versus `performIO`: two methods with one name, one public-to-subclasses wrapper and one private. Readable enough; a name such as `#sendQuery` would separate "run under the lock" from "talk to the driver". Nit.

## Composition with v7's close logic (the merge)

`v7` added a `PgTransaction.performIO` override (v7 `pg.ts:163-177`) that rejects after close and counts `runningStatements`, and `close()` (v7 `pg.ts:185-200`) destroys the connection when a statement is counted. After the merge, the override wraps the lock, so a statement waiting in the lock is counted as running. The design consequence:

- The `closed` check happens before the wait, not after it. A statement admitted before close but still waiting when close runs will later call `client.query()` on a connection that the pool has already ended.
- Data safety holds: `release(err)` makes pg-pool call `client.end()` synchronously (pg-pool 3.14.0 `index.js:384-399`, `:172-181`), which sets `_ending` at once (pg `client.js:735`), and `query()` on an ending client fails without writing to the socket (`client.js:707-711`). The connection is never re-lent because it is destroyed. This is the same outcome as `v7` without the change, where the waiting query sat in pg's own queue and failed with "Connection terminated".
- So the doubt is not a defect introduced by the combination. But the guarantee now rests on pg's private `_ending` flag rather than on the adapter's own `closed` flag. Moving the `closed` check inside the lock would make the adapter state its own guarantee and give the caller the `TransactionAlreadyClosed` error the v7 tests expect.

## Test strategy at the architectural level

The property to prove is "no overlap on a single connection, full concurrency on the pool". The two adapter tests prove each half. Missing: a test for the seam the merge created, a statement queued in the lock when the transaction closes.

## Out of scope / referrals

- adapter-neon also wraps a pg-derived client in transactions. Whether its driver warns is not checked here; a follow-up, not this pull request.
