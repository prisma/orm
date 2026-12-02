# Review spec for prisma/orm#30701 (inferred)

> **Notice:** written by the reviewer, not the author. Inferred from the PR title and body, issue #30623, and the diff. No in-repo spec exists. Range reviewed: `origin/v7...refs/review/pr-30701` (head `207038e54b`).

## Intent

`PrismaBetterSqlite3Adapter` shares one better-sqlite3 connection between the base adapter and an open interactive transaction. Queries on the base adapter must not run inside another caller's open transaction.

## Functional requirements

- `queryRaw`, `executeRaw` (base adapter) and `executeScript` wait while an interactive transaction is open.
- Queries on the transaction object (including the `COMMIT`/`ROLLBACK` the runtime sends before `commit()`/`rollback()`) are not blocked.
- `startTransaction` releases the lock if `BEGIN` fails.

## Non-goals

- Recovery of the SQLite connection after a failed `COMMIT`/`ROLLBACK` (pre-existing; overlaps #29955).
- Cross-process or cross-adapter-instance locking.

## Constraints

- Prisma 7 patch line: bug fixes that fit the existing design. Must match `@prisma/adapter-libsql`, which already locks this way.

## Acceptance criteria

- AC1: a base-adapter write issued during an open transaction is not undone by that transaction's rollback.
- AC2: a base-adapter read issued during an open transaction does not see its uncommitted writes.
- AC3: `executeScript` waits for an open transaction.
- AC4: queries on the transaction itself still run while it is open, and the transaction can commit.
- AC5: a failed `BEGIN` does not leave the lock held.

## Risks

- Behaviour change: a query on the outer client from inside its own `$transaction` callback now waits until the transaction times out, instead of running inside it.
- A leaked lock now blocks every query, not only later transactions.
