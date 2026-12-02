# Code review: prisma/orm#31089

## Summary

A one-line fix in `OuterTransaction.commit()` plus tests. It is correct and matches the transaction design. Two small items before merge: a review thread to answer and one sentence of documentation.

## What looks solid

- Minimal change at the right place (`packages/2-sql-family/5-runtime/src/runtime-transaction.ts` line 282).
- The new test (`test/transaction-commit-after-rollback.test.ts`) asserts the rejection code, that no driver `commit` or `RELEASE` was sent, and that no `ended:` event was added. The edited test in `test/transaction-activity.inside.test.ts` (lines 204–210) now pins that a second `commit()` sends no second `COMMIT`.
- Tests follow the repository rules: no "should", relative source imports, object matchers, small file.

## Findings

- F01 (should fix before merge): CodeRabbit's open thread on line 282 asks that `commit()` after a timed-out transaction's rollback report `TRANSACTION_CLOSED` instead of `TRANSACTION_TIMEOUT`. That is the existing timeout behaviour on main, which `test/transaction-savepoints.test.ts` line 212 pins and the runtime subsystem doc describes ("Expiry prevents late commit"). It is out of scope. Answer and resolve the thread; do not change the code.
- F02 (should fix): `docs/reference/error-reference.md` lines 1639–1643 under `RUNTIME.TRANSACTION_CLOSED` state the savepoint case and "rollback() on a transaction ... whose commit() the database applied", but not that `commit()` on an outer transaction that was already committed or rolled back rejects with this code and sends nothing. Add that sentence (repository rule: keep docs current).
- F03 (nit): the pull request body says "`rollback()` after `commit()` ... still resolve". It does not: it rejects with `TRANSACTION_CLOSED` (`runtime-transaction.ts` lines 310–313; the test at `transaction-activity.inside.test.ts` line 201). The code is right; the description is wrong. Matters only if it is reused as release notes.
- F04 (nit): no test covers `commit()` after a failed `commit()`, or two concurrent `commit()` calls, which the change also fixes.

## Tests fail without the change (by reading)

- New test, "no timeout" case: on main `commit()` resolves and the fixture records `commit` (`transaction-activity-fixtures.ts` line 106), so both `rejects` and `driverCommit(...) == []` fail.
- New test, "a timeout" case and the savepoint case: pass on main. They pin existing behaviour, as the pull request says.
- Edited inside test: on main the second `commit()` resolves, so `rejects` fails.

## Public API

No exported type changes, no new error code, no value-set entry. "API changes named" CI check passes. No upgrade instructions needed. The behaviour change (a call that silently did nothing now rejects) is a bug fix.

## Acceptance criteria

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 | PASS | Code line 282; new test asserts code and no driver `commit`, both timeout modes. |
| AC2 | PASS | `assertOpen()` throws before any `activity.end`; test compares `ended:` events before and after. |
| AC3 | PASS | "no timeout" case and edited inside test fail on main. |
| AC4 | WEAK | Text is still accurate but does not state the outer case (F02). |
| AC5 | PASS | Savepoint test pins `TRANSACTION_CLOSED` and no `RELEASE`. |

## DCO

`6a03bd26a3` is signed off by its author (`rome-xi <2685138823@qq.com>`, matching the author email). The other commits are merges; the DCO check passes.
