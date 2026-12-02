# System-design review: prisma/orm#31023

Range: `origin/v7...refs/review/pr-31023` (head d592773fce, a clean merge of `v7`). Spec: `spec.md` (inferred).

## Problem and new guarantee

InnoDB ends the whole transaction on a deadlock (1213) and on a full lock table (1206). See `row_mysql_handle_errors` in InnoDB (`case DB_DEADLOCK: case DB_LOCK_TABLE_FULL:` roll back the whole transaction; `DB_LOCK_WAIT_TIMEOUT` only when `innodb_rollback_on_timeout` is on). On `v7`, `MariaDbTransaction` (`packages/adapter-mariadb/src/mariadb.ts:87-166`) only knows "closed by us" (`closed`, line 94). After a server rollback the session is back in autocommit mode, so later statements commit one by one and `close('COMMIT')` (line 134-151) sends a `COMMIT` that does nothing. The bug is real.

New guarantee: a `MariaDbTransaction` knows when the server ended it, and refuses every later operation with the error that ended it.

## Subsystem fit

- The knowledge lives in the adapter, which is the only component that sees MySQL error numbers. Correct placement: the transaction manager stays database-agnostic.
- The transaction-manager change (`transaction-manager.ts:520-545, 653-660` on the head) is a general fix: the close and savepoint paths were the only adapter calls not passed through `rethrowAsUserFacing` (start uses it at `v7` line 253; statements in the interpreter). It now matches the rest of the runtime.
- Serializing operations inside the adapter's transaction is the right layer: the transaction manager deliberately runs statements concurrently (`#runStatement`, v7 lines 410-432), and the PlanetScale adapter already serializes in its transaction with a mutex (`adapter-planetscale/src/planetscale.ts:141-165`), so this follows an existing pattern.

## Classification of errors

- 1213: whole-transaction rollback. Correct.
- 1206: whole-transaction rollback in InnoDB. Correct.
- 1205: statement-level by default. Correctly left out. With `innodb_rollback_on_timeout=ON` the bug remains; documented in the code comment.
- Not covered: MariaDB 1020 (`ER_CHECKREAD`, returned under `innodb_snapshot_isolation`, default on in recent MariaDB). Whether it ends the whole transaction was not verified here. Follow-up question, not a blocker.

## Missed cases in other adapters

`@prisma/adapter-planetscale` maps 1213 too (`errors.ts:123`) and has no server-rollback tracking. Whether Vitess keeps the session in a transaction after the backend rolls back was not verified. The new functional test skips PlanetScale (`tests.ts`, `skipDriverAdapter`), which hides the question instead of answering it. A follow-up issue should track it.

## Naming

`rolledBackBy`, `TRANSACTION_ROLLED_BACK_ERRNOS`, `serialize`, `lastOperation` describe what they are. No qualifier prefixes or new public names. The error-number set could live in `errors.ts` beside `mapDriverError`, which owns MySQL error knowledge; minor.

## Test strategy

Three levels prove the right properties: adapter unit tests (refusal, no `COMMIT`, concurrency), transaction-manager unit tests (error mapping), and one functional test that reproduces the issue against a real MySQL. Good.
