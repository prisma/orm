# Review spec for prisma/orm#31023 (inferred)

> Constructed by the reviewing agent. Sources: PR title and body of #31023, issue #30756, and the diff `origin/v7...refs/review/pr-31023` (head d592773fce). No in-repo spec exists. Expectations are inferred.

## Intent

When MySQL/MariaDB (InnoDB) rolls back a whole interactive transaction on the server (deadlock victim, 1213; lock table full, 1206), Prisma must stop treating the transaction as open. Later statements must not run in autocommit mode, and `$transaction()` must reject with a retryable error (P2034 for a deadlock) instead of resolving.

## Functional requirements

1. `@prisma/adapter-mariadb`: after a statement fails with 1213 or 1206, later statements, savepoint commands and `commit()` fail with that error, and no `COMMIT` is sent.
2. Statement-level errors (duplicate key, lock wait timeout 1205 with the server default) leave the transaction usable.
3. A statement sent concurrently with the deadlocking statement must not run in autocommit mode.
4. `rollback()` after a server rollback still releases the connection.
5. `client-engine-runtime`: driver adapter errors from commit, rollback and savepoint commands surface as user-facing errors (P2034 for `TransactionWriteConflict`).

## Non-goals

- Detecting 1205 when `innodb_rollback_on_timeout=ON`.
- Other adapters (PlanetScale).

## Acceptance criteria

- AC1: after 1213/1206, statements, savepoints and commit reject with the original error; no `COMMIT` sent.
- AC2: after a duplicate-key error, the transaction stays usable and commits.
- AC3: a statement sent while the deadlocking one runs is not executed.
- AC4: rollback after a server rollback releases the connection.
- AC5: `TransactionWriteConflict` from commit / COMMIT / savepoint commands rejects with P2034.
- AC6: end to end on MySQL with `js_mariadb`: the deadlock victim's `$transaction()` rejects with P2034 and none of its writes are committed.

## Risks

- Behaviour change for every adapter: commit/rollback/savepoint errors change from raw driver adapter errors to user-facing errors.
- Serializing statements inside a MariaDB transaction removes pipelining of concurrent statements.
