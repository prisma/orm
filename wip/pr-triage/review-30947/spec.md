# Review spec: prisma/orm#30947

> **Inferred spec.** Written by the reviewing orchestrator, not the author. Sources: PR #30947 title and body, issue #30946, the diff `origin/v7...refs/review/pr-30947` (head `e978724c1c`), and `origin/v7` source of `packages/adapter-pg` and `packages/client-engine-runtime/src/transaction-manager/transaction-manager.ts`. No in-repo spec exists.

Review range: `origin/v7...e978724c1c981dfc71e3fab819d1b5782b1682e1`. Contributor commit `50a55dbc80`; merge of `v7` by us at `e978724c1c` (conflict in `packages/adapter-pg/src/pg.ts`).

## Intent

When a statement inside an interactive transaction fails with an error the PostgreSQL server did not report (for example node-postgres's client-side `Query read timeout`, or a socket error), the adapter cannot know the connection's state. The backend may still be running the statement and the transaction may still be open. The connection must not go back to the pool; pg-pool must destroy it.

## Functional requirements

1. `PgTransaction` records the first error from a statement that is not a PostgreSQL server error.
2. When the transaction closes (`commit()` or `rollback()`) with no statement running, it calls `client.release(err)` with that error, so pg-pool destroys the client.
3. Server errors (`DatabaseError` with `code` and `severity`: unique violation, serialization failure, server-side `statement_timeout`) keep today's behaviour: `release()` with no error, connection reused.
4. The `close()` behaviour from `v7` stays: at most one release; a statement still running releases with an error.

## Non-goals

- Other adapters (`adapter-neon` has the same shape; author flagged it and left it out).
- Errors outside a transaction (pg-pool's `pool.query` already releases with the error).

## Acceptance criteria

- AC1: after a non-server error in a transaction, `commit()` and `rollback()` release the client with that error.
- AC2: after a server error, `rollback()` releases with no error.
- AC3: a transaction with no error releases with no error.
- AC4: only the first non-server error is kept.
- AC5: a non-`Error` rejection is wrapped in an `Error` before release.
- AC6: `v7`'s close-once and statement-still-running behaviour is unchanged.

## Risks

- Healthy connections dropped after client-side errors that do not damage the connection (cost: one reconnect).
- Merge with `v7`'s query lock and `close()`.
