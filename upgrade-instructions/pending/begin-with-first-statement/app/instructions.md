---
changes:
  - id: postgres-begin-with-first-statement
    summary: |
      On PostgreSQL and Supabase, an ORM write of several statements sends its `BEGIN` together with the first statement, which saves a round trip. When the connection is lost during that first statement, the call rejects with `SqlConnectionError`, no longer with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`. Middleware that counts failed statements, and tools that count the statements sent through `pg`, see a small difference.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "RUNTIME\\.TRANSACTION_ROLLBACK_FAILED"
        - "\\bactivityEnded\\b"
        - "(?:Client|Pool)\\.prototype\\.query\\b"
---

## `postgres-begin-with-first-statement`

This concerns PostgreSQL and Supabase clients, and only a write for which the ORM opens a transaction itself, such as a create with nested rows outside `db.transaction()`. `db.transaction()` and `postgresServerless()` work as before. Most applications need no change. Look for these:

- **Code that handles a lost connection by the code `RUNTIME.TRANSACTION_ROLLBACK_FAILED`.** When the connection is lost during the first statement of such a write, the call now rejects with the `SqlConnectionError` itself, which used to be the `cause`. Nothing was stored in that case. Later statements still give `RUNTIME.TRANSACTION_ROLLBACK_FAILED`, so handle both:

```ts
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';

const lost = SqlConnectionError.is(error) || SqlConnectionError.is(error.cause);
```

- **Middleware that counts or logs failed statements.** When the transaction can't start, because the connection is lost or the server refuses the `BEGIN`, the first statement now also starts and ends `failed`. Before, only the transaction did.

- **Middleware that warns about slow statements.** The time of the first statement now includes the `BEGIN`.

- **Tests and tools that count what goes through `pg`'s `query()`.** They see one query fewer for such a write, from the second one on each connection. When OpenTelemetry's instrumentation of `pg` is set to add trace comments to queries, that first statement has none; its span is recorded as before.

- **Tools that replace the query object given to `pg`'s `query()` by a copy.** Each connection first finds out whether that happens and then keeps sending the `BEGIN` separately, so this works. Only a tool that copies some queries and not others can make a write fail, once per connection, with `DRIVER.QUERY_COPIED`. Nothing is stored then, and the write can be sent again.
