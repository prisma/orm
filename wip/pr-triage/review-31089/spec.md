# Review spec for prisma/orm#31089 (inferred)

> This spec was written by the reviewing agent. It is inferred from issue #31080, the pull request title and body, and the diff. No in-repo spec exists for this change.

Review range: `origin/main...refs/review/pr-31089` (head `acd4f7b73c`, a clean merge of main). Contributor commit: `6a03bd26a3`.

## Intent

On a hand-driven SQL transaction (`connection.transaction()` with no timeout), `commit()` after `rollback()` sends `COMMIT` to the driver and resolves. It should reject with `RUNTIME.TRANSACTION_CLOSED`, as it already does when a timeout is set.

## Acceptance criteria (from issue #31080)

- AC1: `commit()` after a successful `rollback()` rejects with `RUNTIME.TRANSACTION_CLOSED` and sends nothing to the driver, with or without a timeout.
- AC2: the transaction's activity is not ended a second time.
- AC3: a test in `packages/2-sql-family/5-runtime/test/` fails on `main`.
- AC4: `docs/reference/error-reference.md` still reads correctly.
- AC5: a savepoint's `commit()` after its `rollback()` is checked.

## Non-goals

`withTransaction` and `db.transaction(cb)` (they settle once). Mongo transactions. The timeout path's error codes.
