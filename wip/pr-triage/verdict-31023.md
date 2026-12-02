# #31023 fix(adapter-mariadb): end the transaction when the server rolls it back

Base `v7`, author `hassanabrar202`, opened 2026-11-12, rebased onto #30995 on 2026-11-14, signed off, mergeable.

**What it changes.** Two parts.
- `adapter-mariadb`: after a deadlock (1213) or a full lock table (1206), InnoDB has already rolled back the whole transaction. The transaction now keeps that error, refuses later statements and savepoints with it, and fails `commit()` with it instead of sending `COMMIT`. Statements on the transaction run one at a time so a concurrent one cannot slip through. 1205 (lock wait timeout) is deliberately left out.
- `client-engine-runtime`: errors from commit, rollback and savepoint commands now go through `rethrowAsUserFacing`, so they reach users as Prisma codes (P2034 here) instead of raw `DriverAdapterError`.

**Safety.** Adapter and runtime source, unit tests, one functional test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30756 is open, filed by `ZoeCell` (not the author). Matches: after a deadlock the callback catches, keeps writing in autocommit, and `$transaction()` resolves.
2. Bug present: `origin/v7:packages/adapter-mariadb/src/mariadb.ts` `MariaDbTransaction` tracks only `closed`; nothing records a server rollback. The runtime half: `origin/v7:packages/client-engine-runtime/src/transaction-manager/transaction-manager.ts` `#closeTransaction` (line 624) and the savepoint helpers rethrow adapter errors raw.
3. Right layer: yes for both. The adapter knows its server's semantics; the runtime owns the mapping to Prisma codes.
4. Tests: adapter unit tests, transaction-manager unit tests, and a MySQL functional test with two transactions locking rows in opposite order. Author reports the functional test fails on `v7`. Not executed, needs CI.
6. Same mistake elsewhere: `adapter-planetscale` maps 1213 to `TransactionWriteConflict` (`origin/v7:packages/adapter-planetscale/src/errors.ts:123`) but has no rollback tracking, and MySQL semantics are the same. `adapter-mssql` maps deadlock victim 1205 the same way (`origin/v7:packages/adapter-mssql/src/errors.ts:121`), and SQL Server also rolls back the whole transaction of a deadlock victim. Neither is covered; I have not verified how their drivers behave after the server rollback. Ask the contributor to check them, or check them ourselves before merge.
7. Not applicable.

**Overlap.** The runtime half covers #30716 (commit-time P2034 on PostgreSQL) and more paths, so #30716 can close when this lands.

**Verdict: Approve CI and review.** Real bug, careful fix, already rebased. Partial only in the sense of point 6. Waiting on us since 2026-11-12.

**Draft reply:**
> Thank you, this is a careful fix and the rebase onto #30995 is appreciated. One thing before we merge: `adapter-planetscale` maps 1213 the same way and `adapter-mssql` maps SQL Server's deadlock victim error (1205), and both servers roll back the whole transaction in that case. Could you check whether those adapters have the same problem and, if so, apply the same treatment here? We're approving CI in the meantime.
