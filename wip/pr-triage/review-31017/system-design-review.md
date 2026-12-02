# System-design review: prisma/orm#31017 (base `v7`)

Range: `origin/v7...pull/31017/head` (merge base `4c3db4a2cd`, head `e2ac07ad7f`). Spec: `spec.md` (inferred).

## Problem and new guarantee

Since nested transactions shipped (#21678), "a `$transaction` on an interactive-transaction client is a savepoint in the outer transaction" holds for the callback form only. The array form does not: `_transactionWithArray` (v7 `packages/client/src/runtime/getPrismaClient.ts:773-803`) always builds a fresh `kind: 'batch'` transaction and hands it to each promise through `requestTransaction` (line 800). `createPrismaPromise` then runs the callback with that batch transaction instead of the itx it was bound to (v7 `packages/client/src/runtime/core/request/createPrismaPromise.ts:30-38, 61-70`), so the queries go to a new connection and commit on their own. The bug is real, and silent.

The PR makes the guarantee hold for both forms: in a nested scope, the array form opens a savepoint through the same code as the callback form and runs its queries in order on it.

## Subsystem fit

- The fix is at the cause: the place that chose the transaction kind (`_transactionWithArray`) now consults the scope context that the callback form already uses (`getItxScopeContext`). No new transaction kind, no change to the engine or `TransactionManager`.
- Sharing `_withInteractiveTransaction` between the callback and the nested array path keeps one implementation of scope-stack checks, savepoint start, ordered close and rollback. This is the right shape; two copies would drift.
- Savepoint (not "just run on the outer transaction") is the right choice: it keeps the array form's all-or-nothing meaning, the same as at top level, and matches the callback form.
- Widening `PrismaPromise.requestTransaction` to `PrismaPromiseTransaction` makes the interface say what `createPrismaPromise` already accepts (its `_callback` handles both kinds). No other implementation exists in the repo.

## Symmetry

- MongoDB: the callback form's "no nested transactions" check lives in `$transaction` (v7 line 938); the array form's copy lives in `_nestedTransactionWithArray` (PR head line 832). Same message, two places. Acceptable, but the asymmetry means the new branch is not covered by the existing MongoDB runtime test (see code review F01).
- Options: on a nested scope the engine ignores `isolationLevel`, `maxWait` and `timeout` (v7 `packages/client-engine-runtime/src/transaction-manager/transaction-manager.ts:192-211`). The callback form already silently ignores them; the array form now does too, where before it honoured them on its separate connection. Consistent, but undocumented.

## Naming

`_nestedTransactionWithArray` and `_withInteractiveTransaction` follow the file's `_transactionWith*` convention and say what they do. No typology concerns.

## Test strategy

Functional tests in `packages/client/tests/functional/interactive-transactions/tests.ts` across the full provider matrix are the right level: the property is end-to-end (connection and visibility). Covered: outer rollback, visibility before commit (PostgreSQL only), caught failure with savepoint rollback. Not covered: the MongoDB branch.

## Verdict (architect lens)

Sound design that closes a real gap in the nested-transaction model at its cause. No architectural blockers.
