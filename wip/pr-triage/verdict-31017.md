# #31017 fix(client): run array $transaction inside the outer interactive transaction

Base `v7`, author `hassanabrar202`, opened 2026-11-12, signed off, mergeable.

**What it changes.** `tx.$transaction([...])` called on an interactive-transaction client today runs as a separate batch on another pooled connection and commits at once, so its writes survive when the outer transaction rolls back. The PR makes it open a nested transaction (a savepoint) on the outer connection and run the queries in order, reusing the callback form's code. MongoDB throws a validation error for the nested array form.

**Safety.** Client runtime code and new cases in the existing functional suite. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30755 is open, filed by `ZoeCell` (not the author), with a full reproduction showing different connection ids. Matches.
2. Bug present: `origin/v7:packages/client/src/runtime/getPrismaClient.ts` `_transactionWithArray` (about line 773) never checks `getItxScopeContext(this)`; only `_transactionWithCallback` does, and it alone reuses the outer transaction through `newTxId`.
3. Right layer: yes. The savepoint support added in 7.5.0 (#21678) already exists; the array path just never used it.
4. Tests: three functional tests (rollback with the outer transaction, a failed nested array caught while the outer commits, not visible from outside before commit). The author reports the first two fail on `v7`. Not executed, needs CI.
6. Same mistake elsewhere: none found. Both entry points go through `_transactionWithArray`.
7. Not applicable.

**Review points.** On MongoDB the nested array form now throws instead of running as its own transaction. That matches the nested callback form, which already throws the same `PrismaClientValidationError` (`origin/v7:packages/client/src/runtime/getPrismaClient.ts:938`). `isolationLevel` passed to a nested array form is forwarded to a savepoint start, as the callback form already does.

**Verdict: Approve CI and review.** Real bug reported by someone else, fixed by reusing the existing nested-transaction code. Waiting on us since 2026-11-12.

No reply needed beyond the normal review.
