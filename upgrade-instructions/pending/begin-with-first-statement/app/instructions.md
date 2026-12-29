---
changes:
  - id: postgres-begin-with-first-statement
    summary: |
      On PostgreSQL and Supabase, an ORM write of several statements sends its `BEGIN` together with the first statement, which saves a round trip. When the connection is lost during that first statement, the call usually rejects with `SqlConnectionError`, no longer with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`. Middleware that counts failed statements, and tools that count the statements sent through `pg`, see a small difference.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "RUNTIME\\.TRANSACTION_ROLLBACK_FAILED"
        - "\\bactivityEnded\\b"
        - "(?:Client|Pool)\\.prototype\\.query\\b"
---

## `postgres-begin-with-first-statement`

This concerns PostgreSQL and Supabase clients, and only a write for which the ORM opens a transaction itself, such as a create with nested rows outside `db.transaction()`. `db.transaction()` and `postgresServerless()` work as before. Most applications need no change. Look for these:

- **Code that handles a lost connection by the code `RUNTIME.TRANSACTION_ROLLBACK_FAILED`.** When the connection is lost during the first statement of such a write, the call now usually rejects with the `SqlConnectionError` itself, which used to be the `cause`. Nothing was stored in either case. The old code still comes for the first such write on each connection, whose `BEGIN` goes by itself, when the server had already confirmed the `BEGIN` before the connection was lost, and for later statements. So handle both:

```ts
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';

const lost = SqlConnectionError.is(error) || SqlConnectionError.is(error.cause);
```

- **Middleware that counts or logs failed statements.** When the transaction can't start, because the connection is lost or the server refuses the `BEGIN`, the first statement now also starts and ends `failed`. Before, only the transaction did.

- **Middleware that warns about slow statements.** The time of the first statement now includes the `BEGIN`.

- **Tests and tools that count what goes through `pg`'s `query()`.** They see one query fewer for such a write, from the second one on each connection. When OpenTelemetry's instrumentation of `pg` is set to add trace comments to queries, that first statement has none; its span is recorded as before.

- **Your own function in the place of a client's `query()`,** set on the client, in a subclass of `pg.Client` or with a `Proxy`. Nothing changes: the `BEGIN` goes separately, and your function gets the same strings and query objects as before.

- **Tools and code that patch `query()` on `pg`'s `Client` class.** The first such write on each connection finds out whether the patch gets in the way, for example because it passes on a copy of the query. If so, that write still succeeds, and the `BEGIN` goes separately from then on. Only a patch that treats some queries differently from others can make a write fail, once. If it passes on a plain copy, the error is `DRIVER.QUERY_COPIED`: nothing is stored, and the write can be sent again. If it builds a new query from `text` and `values`, the error is `DRIVER.TRANSACTION_START_UNCONFIRMED`: the first statement may have been stored, so check the data first.

- **Code that handles `Query read timeout`,** the error of `pg`'s option `query_timeout`. When the time runs out before the server has answered the `BEGIN`, such a write can now reject with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`, with that error as its `cause`, and take twice the limit. Before, it rejected with `Query read timeout` itself. Nothing is stored in either case.

- **A connection pooler that has not been tried with this.** PgBouncer and Supavisor work. If yours drops the answer to the `BEGIN`, such a write fails with `DRIVER.TRANSACTION_START_UNCONFIRMED`. Its first statement may then have been stored, so check the data before you send the write again.
