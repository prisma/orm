# System-design review: prisma/orm#31089

## What changes

`OuterTransaction.commit()` in `packages/2-sql-family/5-runtime/src/runtime-transaction.ts` (line 282) now calls `assertOpen()` always, not only when the transaction has a timeout. No new concept, type, name or export is added. The framework domain (`packages/1-framework`) is not touched.

## Fit with the recorded design

- ADR 326 says "A level that is closed reports `RUNTIME.TRANSACTION_CLOSED`", and the runtime subsystem doc (section on callback deadlines) says the closed-transaction refusal "holds for every transaction, with or without a timeout". The old guard made the outer transaction's own `commit()` the one place where that was not true. The change removes that exception, so it fixes the cause, not a symptom.
- It makes the outer transaction match the savepoint, whose `commit()` already refuses once closed (`Savepoint.assertAcceptsStatements`, line 425).
- With no timeout, `assertOpen()` only adds the `isClosed` check: the deadline is infinite and the abort signal is only aborted by `expire()`, which needs a timer. So the timeout path is unchanged, and so is `withTransaction`, which never calls `commit()` on a closed transaction.

## Cases the fix also covers

`closed` is set by `stopDeadline()` synchronously at the start of `commit()` and `rollback()`. So the change also refuses: a second `commit()` after `commit()`; `commit()` after a failed `commit()` or failed `rollback()`; and a second `commit()` called while the first is still in flight. Each of these used to send a second `COMMIT` on an untimed transaction. All are consistent with the design.

## Other places with the same problem

None. `OuterTransaction` and `Savepoint` are the only `RuntimeTransaction` implementations; every SQL target (Postgres, MySQL, MariaDB, SQLite) and Supabase use them through `SqlRuntime`. Mongo has no hand-driven `commit()`.

## Architect-level concerns

None.
