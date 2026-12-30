---
changes:
  - id: postgres-begin-with-first-statement
    summary: |
      On PostgreSQL and Supabase, an ORM write of several statements sends its `BEGIN` together with the first statement, which saves a round trip. When the connection is lost during that first statement, the call usually rejects with `SqlConnectionError`, no longer with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`. Middleware that counts failed statements sees a small difference.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "RUNTIME\\.TRANSACTION_ROLLBACK_FAILED"
        - "\\bactivityEnded\\b"
---

## `postgres-begin-with-first-statement`

This concerns PostgreSQL and Supabase clients, and only a write for which the ORM opens a transaction itself, such as a create with nested rows outside `db.transaction()`. `db.transaction()` and `postgresServerless()` work as before. Most applications need no change. Look for these:

- **Code that handles a lost connection by the code `RUNTIME.TRANSACTION_ROLLBACK_FAILED`.** When the connection is lost during the first statement of such a write, the call now usually rejects with the `SqlConnectionError` itself, which used to be the `cause`. Nothing was stored in either case. The old code still comes when the server had already confirmed the `BEGIN` before the connection was lost, for later statements, and where the `BEGIN` still goes by itself. So handle both:

```ts
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';

const lost = SqlConnectionError.is(error) || SqlConnectionError.is(error.cause);
```

- **Middleware that counts or logs failed statements.** When the transaction can't start, because the connection is lost or the server refuses the `BEGIN`, the first statement now also starts and ends `failed`. Before, only the transaction did.

- **Middleware that warns about slow statements.** The time of the first statement now includes the `BEGIN`.

- **Tests that check the messages to the database.** A test that records what a client sends sees the `BEGIN` and the first statement in one message.

- **Your own function in the place of a client's `query()`,** set on the client, in a subclass of `pg.Client` or with a `Proxy`. Nothing changes: the `BEGIN` goes separately, and your function gets the same strings and query objects as before.

- **Tools and code that patch `query()` on `pg`'s `Client` class,** such as OpenTelemetry, Datadog and Sentry. Nothing changes: when the driver finds a patch, the `BEGIN` goes separately, and the patch gets the same strings and query objects as before. Such an application doesn't gain the round trip.

- **Code that handles `Query read timeout`,** the error of `pg`'s option `query_timeout`. When the time runs out before the server has answered the `BEGIN`, such a write can now reject with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`, with that error as its `cause`, and take twice the limit. Before, it rejected with `Query read timeout` itself. Nothing is stored in either case.

- **A connection pooler that has not been tried with this.** PgBouncer 1.26 works, and so did Supavisor 2.10.6 with an earlier version of this change. If yours drops the answer to the `BEGIN`, such a write fails with `DRIVER.TRANSACTION_START_UNCONFIRMED`. Its first statement may then have been stored, so wait until the server has finished it, and check the data, before you send the write again. The driver closes the connection. If you gave `postgres()` a single `pg.Client`, it is closed too, and you have to make a new client and a new `db`. To make the driver send the `BEGIN` by itself, as before, give every `pg` client a `query()` of its own:

```ts
const pool = new pg.Pool({ connectionString });
pool.on('connect', (client) => {
  client.query = client.query.bind(client);
});
const db = postgres({ contract, pg: pool });
```
