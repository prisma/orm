# #30716 fix(adapter-pg): map commit-time write conflicts to P2034

Base `v7`, author `Karl-maker`, opened 2026-10-13, signed off.

**What it changes.** Adds `.catch(rethrowAsUserFacing)` to `TransactionManager.commitTransaction`, so a serialization failure raised at `COMMIT` reaches users as `P2034` instead of a bare `DriverAdapterError`. Adds a PostgreSQL functional test that builds a write-skew conflict.

**Safety.** One runtime file and a new functional test. Nothing CI would run beyond the test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30580 is open, filed by `ralstat` (not the author), with a measured 6.x vs 7.x table. Matches.
2. Bug still present: `origin/v7:packages/client-engine-runtime/src/transaction-manager/transaction-manager.ts:338-360` (`commitTransaction`) has no user-facing conversion; `startTransaction` has one at line 253. `#closeTransaction` (line 624) runs `COMMIT`, rolls back, and rejects with the raw adapter error.
3. Right layer: yes, the runtime turns adapter error kinds into Prisma codes.
4. Test: functional test with barriers so the conflict happens at `COMMIT`. Not executed, needs CI.
6. Same mistake elsewhere: `rollbackTransaction` and the savepoint commands (`#releaseSavepoint`, `#requiredRollbackToSavepoint`) also pass adapter errors through raw. This PR covers only commit. #31023 maps errors inside `#closeTransaction` and in the savepoint commands, which covers commit, rollback and nested transactions.
7. Not applicable.

**Other points.** The branch conflicts with `v7`: #30995 rewrote `commitTransaction`. Maintainers can push, and the change is one line to reapply.

**Verdict: Close, superseded by #31023.** The fix is right but partial, and #31023 contains the same mapping for every close path and is already rebased on #30995. Close this one when #31023 merges, with thanks. If #31023 stalls, this one is the fallback: reapply the line on current `v7` and add the rollback and savepoint paths.

**Draft reply (after #31023 merges):**
> Thank you for tracking this down and for the careful write-skew test. #31023 maps adapter errors to Prisma error codes inside the transaction manager's close step, which covers commit, rollback and nested transactions, and it has now merged, so commit-time write conflicts surface as P2034. I'm closing this one as covered by it. Thanks again for the clear diagnosis in #30580.
