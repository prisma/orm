# #30930 fix(adapter-pg): serialize queries within transactions to prevent concurrent client query deprecation (#30925)

Base `v7`, author `praveen-kumary`, opened 2026-10-31, last push 2026-11-06, signed off.

**What it changes.** Chains every `performIO` call in `PgTransaction` through a promise queue so queries on the transaction's single connection run one at a time, which stops pg 8.20+'s "client.query() while already executing" deprecation warning (an error in pg 9). Adds a `closing` flag and makes `commit()`/`rollback()` wait for the queue.

**Safety.** Adapter source and a unit test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30925 is open, filed by `mrcattington`, with a later confirmation. The same bug is #29407.
2. Bug present: the interpreter's `join` and `concat` nodes run children with `Promise.all`, and on `v7` `PgTransaction.performIO` has no serialization.
3. Right layer: the adapter, yes. On `v7` the base client is always a `pg.Pool`, so serializing in `PgTransaction` covers every single-connection case today. #29979 instead puts it in the base `PgQueryable` with an opt-out for the pool, as `aqrln` (admin) asked in review; functionally the two are close.
4. Test: one unit test. Not executed, needs CI.

**Other points.** Conflicts with `v7`. Its `closing` flag and the wait in `commit()`/`rollback()` overlap what #29954 and #30995 added (`closed`, `runningStatements`, `TransactionAlreadyClosed`).

**Overlap.** #29468 (April) and #29979 (August, `gadcam`) fix the same thing. #29979 follows the admin's review: serialization in the base queryable with an opt-out for the pool, and has answered three review comments from `aqrln`. #29979 is the one to carry.

**Verdict: Close, superseded by #29979.** Waiting on us since 2026-10-31.

**Draft reply:**
> Thank you for this, and sorry for the wait. This bug already has #29979, which puts the serialization in the shared queryable. It came first and has been through review. We're going ahead with that one, so I'm closing this as a duplicate. Thanks for helping chase it down.
