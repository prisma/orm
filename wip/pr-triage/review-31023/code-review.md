# Code review: prisma/orm#31023

Range: `origin/v7...refs/review/pr-31023` (head d592773fce). Reviewed by reading only; no code run.

## Summary

The change fixes the cause: the MariaDB adapter now records a server-side rollback and refuses later work, and the transaction manager maps close and savepoint errors to user-facing errors. No defect that blocks merge was found.

## What looks solid

- `performIO` records the error only for 1213/1206 and rethrows it unchanged (`mariadb.ts` head, `performIO`).
- `close()` sets `closed`, waits for the running statement, then refuses `COMMIT` with the recorded error, still running cleanup and release in `finally`. A `ROLLBACK` after a server rollback is still sent (harmless) and releases the connection.
- `serialize` never lets a rejected operation poison the chain (`lastOperation = result.catch(() => undefined)`).
- Waiting in `close()` for the running statement adds no new wait: MySQL runs commands on one connection in order, so a `ROLLBACK` sent by the old code also waited behind it.
- `rethrowAsUserFacing` rethrows non-adapter errors unchanged (`user-facing-error.ts:29-32` on v7), so existing tests that inject plain `Error`s are unaffected.

## Findings

- F01 (should fix, follow-up): PlanetScale adapter not checked for the same bug; functional test skips it with "The fix is in @prisma/adapter-mariadb". Location: `packages/client/tests/functional/issues/30756-mysql-deadlock-ends-transaction/tests.ts` (skipDriverAdapter). Suggestion: open an issue for `adapter-planetscale` and reference it in the skip reason.
- F02 (should note in release notes): user-visible change for every adapter. Errors from `COMMIT`, `ROLLBACK` and savepoint commands now reach the user as known request errors (for example a Postgres serialization failure or deferred constraint failure at `COMMIT` becomes P2034/P2002/P2003, unknown codes P2039) instead of raw `DriverAdapterError`s. Location: `transaction-manager.ts` head, `#closeTransaction` catch. An improvement, but worth a release-note line.
- F03 (nit, accepted cost): serializing transaction operations stops the mariadb driver pipelining concurrent statements (`Promise.all`) inside an interactive transaction. Correctness requires it; no change asked.
- F04 (nit, follow-up question): MariaDB 1020 (`ER_CHECKREAD`, snapshot isolation) not classified; verify whether it ends the transaction.
- F05 (nit, pre-existing): after a failed commit the manager records the transaction as `committed` (`#closeTransaction` finally, v7 line 657), so a later call reports "already committed". Not introduced here.
- F06 (nit): two CodeRabbit threads are unresolved but outdated; the current code addresses both (serialization; `#releaseSavepoint` mapping). Resolve before merge.

## Deferred

- 1205 with `innodb_rollback_on_timeout=ON`: out of scope; the adapter cannot know the setting without a query.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 | PASS | `assertOpen` throws `rolledBackBy`; `close` throws before `client.query`. Test asserts rejections, `execute` called once, sent queries `['BEGIN']`, release once. Fails on v7: second `executeRaw` resolves. |
| AC2 | PASS | 1062 not in the set. Test asserts usable and `['BEGIN','COMMIT']`. Passes on v7 too (regression guard). |
| AC3 | PASS | Both via `serialize`. Test asserts `execute` called once. Fails on v7 (called twice). |
| AC4 | PASS | Test asserts release once. Passes on v7 too (guard). |
| AC5 | PASS | Catches added. Tests assert `UserFacingError` P2034 for phantom commit, COMMIT statement, release, rollback-to and create savepoint. Fail on v7 (raw error). |
| AC6 | PASS (by reading; CI pending) | Barrier forces opposite lock order; asserts one rejection with P2034, only winner's first item, balances 90/90. On v7 both resolve, so `toHaveLength(1)` fails. |

DCO: both contributor commits (ffba1ad265, 7ceb567aa9) carry `Signed-off-by: hassanabrar202 <hassanabrar202@gmail.com>`, matching the author. The merge commit d592773fce is ours and signed off.
