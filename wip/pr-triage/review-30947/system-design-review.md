# System-design review: prisma/orm#30947

Range `origin/v7...e978724c1c`. Spec: `spec.md` in this folder (inferred).

## Problem and the guarantee it adds

The adapter owns the decision "is this pooled connection safe to lend again?". Before this change, `PgTransaction.close()` on `v7` answers it only by counting adapter-level statements in flight (`packages/adapter-pg/src/pg.ts:219-234` at `origin/v7`). That count says nothing about node-postgres's own state. After a client-side `query_timeout`, the statement's promise has rejected (count back to 0) while pg still holds it as the active query on the socket.

The engine's close path makes this concrete. `client-engine-runtime/src/transaction-manager/transaction-manager.ts:647-652` (v7) sends `ROLLBACK` with `executeRaw`, then calls `tx.rollback()` in a `finally`. With `query_timeout` set, pg queues the `ROLLBACK` behind the still-active statement, times it out too, and removes it from its queue without sending it. `rollback()` then sees no running statement and calls `release()`; the connection returns to the pool inside an open transaction. The bug is real on current `v7`.

The new guarantee: any statement error PostgreSQL did not report marks the connection as unknown, and the pool destroys it on close. This is the right rule at the right layer. It is general (covers a timed-out statement, a timed-out `COMMIT` or `ROLLBACK`, a dropped socket) and depends on no pg internals or message text.

## Subsystem fit and boundaries

- Change stays inside `adapter-pg`: `pg.ts` and `errors.ts`. No engine, framework or driver-adapter-utils change.
- It reuses the adapter's existing classifier `isDriverError` (`errors.ts:209-218`), now exported. That classifier already defines "server error" for error mapping, so the two decisions share one definition. Good.
- It hooks the existing `onError` extension point of `PgQueryable` (`pg.ts:163-171`), which every statement failure from `client.query` passes through. Errors that do not touch the connection (`assertOpen`'s `TransactionAlreadyClosed`, `mapArg`, column-type mapping, user-defined type parser) do not pass through it, so they cannot mark the connection.

## Naming

`#releaseError` names what the value is used for (the argument to `release`), not what it means ("the connection's state is unknown"). Acceptable for a private field; no typology issue.

## Consistency with the rest of the system

- `adapter-neon/src/neon.ts` (v7, `close()` around lines 173-186) has the same `release()` with no error and the same exposure. The rule should hold for both adapters; otherwise Neon users keep the bug.
- Non-transactional queries already behave this way: pg-pool's `pool.query` releases with the error.

## Test strategy at the architectural level

The property to prove is "the pool destroys the client". The new tests prove only "`release` was called with the error" against a hand-made mock. `v7` already has a harness with a real `pg.Pool` and stubbed `pg.Client` that asserts `pool.totalCount` (`__tests__/pg.test.ts:397-530`). Using it would prove the outcome rather than the call.

## Verdict (architect lens)

Sound design, correct layer, minimal. Two points for the code pass: the Neon twin, and testing the outcome with the real-pool harness.
