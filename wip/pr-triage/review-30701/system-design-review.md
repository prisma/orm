# System-design review: prisma/orm#30701

Range: `origin/v7...refs/review/pr-30701` (head `207038e54b`). Spec: `spec.md` in this folder (inferred). No `.drive/CODE-REVIEW.md` on `v7`.

## Problem and the new guarantee

On `v7`, `PrismaBetterSqlite3Adapter` uses one connection for everything. `startTransaction` takes a private `#mutex` and runs `BEGIN` (`packages/adapter-better-sqlite3/src/better-sqlite3.ts:179`, `:219-221`). The base adapter's `performIO`, `executeIO` and `executeScript` take no lock (`:88`, `:105`, `:194`). The client runtime sends any query outside a transaction to the base adapter, so a concurrent request runs inside another request's open transaction. The bug is real.

The change adds one guarantee: while a transaction is open on the adapter, no statement from the base adapter reaches the connection. It does this by making the transaction's lock and the base adapter's statement lock the same lock (`protected readonly lock` on the shared queryable base class, PR head `:47`).

## Subsystem fit

- This is the same design `@prisma/adapter-libsql` already uses on `v7`: one mutex on the base queryable, taken per statement (`packages/adapter-libsql/src/libsql.ts:78-88`, `:152-158`) and held by `startTransaction` until `commit()`/`rollback()` (`:177-185`). The fix brings the two SQLite adapters into line; it invents nothing.
- The concern stays inside the adapter that owns the shared connection. No runtime, driver-adapter-utils or client change. Correct place: the pooled adapters get the same guarantee from separate connections.
- The transaction subclass inherits its own `lock`, so statements on the transaction never contend with the parent's lock. This is what prevents a self-deadlock on the runtime's `COMMIT`/`ROLLBACK` (the adapter reports `usePhantomQuery: false`, so those are sent through `tx.executeRaw` before `commit()`/`rollback()`; `packages/client-engine-runtime/src/transaction-manager/transaction-manager.ts:633-653`).

## Naming

`lock` matches the concept and libsql's `LOCK_TAG`. It replaces `#mutex`, so the adapter still has one lock, not two. No new public surface; `lock` is `protected` on an unexported class.

## Behaviour change that the design implies

A query on the outer client from inside that client's own `$transaction` callback now waits for the transaction, which cannot finish until the callback returns. It resolves only when the transaction times out (default 5 s) and is rolled back; the callback's next statement then fails. Before, that query ran inside the transaction. This is the correct isolation and matches libsql, but it is user-visible on a patch line and should appear in the release notes.

## Lock leak exposure

Because the lock now covers every statement, any path that leaves it held blocks the whole adapter, where before it only blocked later transactions. The PR handles the one path inside the adapter (`BEGIN` failure). The runtime always calls `rollback()` after a failed `COMMIT` and in a `finally` after `ROLLBACK` (`transaction-manager.ts:636-639`, `:649-653`), and `#discardStartedTransaction` does the same for a transaction that started after its start timeout (`:321-335`). I found no runtime path that drops a started transaction without releasing it.

## Test strategy

The property to prove is "base statements cannot interleave with an open transaction", at the adapter level with a real in-memory database. The new test file does exactly that. A client-level test (two concurrent requests through `PrismaClient`) would be stronger evidence, but the adapter level is where the defect lives and the functional suite on CI runs the adapter through the client.

## Out of scope

Recovering the connection after a failed `COMMIT`/`ROLLBACK` (the connection may still be inside a SQL transaction when the lock is released). Pre-existing, not worsened; overlaps open #29955.
