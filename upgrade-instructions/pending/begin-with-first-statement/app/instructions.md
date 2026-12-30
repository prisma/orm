---
changes:
  - id: postgres-begin-with-first-statement
    summary: |
      On PostgreSQL and Supabase, an ORM write of several statements sends its `BEGIN` together with the first statement, which saves a round trip. When the connection is lost during that first statement, the call usually rejects with `SqlConnectionError`, no longer with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`. Middleware that counts failed statements sees a small difference.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "RUNTIME\\.TRANSACTION_ROLLBACK_FAILED"
        - "\\bSqlConnectionError\\b"
        - "\\bactivityEnded\\b"
        - "\\bactivityFinalized\\b"
---

## `postgres-begin-with-first-statement`

This concerns PostgreSQL and Supabase clients, and only a write for which the ORM opens a transaction itself, such as a create with nested rows outside `db.transaction()`. `db.transaction()` and `postgresServerless()` work as before. Most applications need no change. Look for these:

- **Code that handles a lost connection by the code `RUNTIME.TRANSACTION_ROLLBACK_FAILED`,** or that looks for a `SqlConnectionError` only in the `cause` of an error. When the connection is lost during the first statement of such a write, the call now usually rejects with the `SqlConnectionError` itself, which used to be the `cause`. Nothing was stored in either case. The old code still comes when the server had already confirmed the `BEGIN` before the connection was lost, for later statements, and where the `BEGIN` still goes by itself. So handle both:

```ts
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';

const lost =
  SqlConnectionError.is(error) ||
  (error instanceof Error && SqlConnectionError.is(error.cause));
```

- **Middleware that counts or logs failed statements.** When the transaction can't start, because the connection is lost or the server refuses the `BEGIN`, the first statement now also starts and ends `failed`. Before, only the transaction did.

- **Middleware that acts on the outcome `rolled-back`.** When something between the driver and the server loses or changes an answer to the `BEGIN` or the first statement, the two are finalized `unknown`, because the statement may be stored. The write then fails with `DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT`, with `DRIVER.QUERY_TIMEOUT` when `query_timeout` passes first, or with the error of PostgreSQL if it refused the statement.

- **Middleware that warns about slow statements.** The time of the first statement now includes the `BEGIN`.

- **Tests that check the messages to the database.** A test that records what a client sends sees the `BEGIN` and the first statement in one message.

- **Your own function in the place of a client's `query()`,** set on the client, in a subclass of `pg.Client` or with a `Proxy`. Nothing changes: the `BEGIN` goes separately, and your function gets the same strings and query objects as before.

- **Tools and code that patch `query()` on `pg`'s `Client` class,** such as OpenTelemetry, Datadog and Sentry. Nothing changes: when the driver finds a patch, the `BEGIN` goes separately, and the patch gets the same strings and query objects as before. Such an application doesn't gain the round trip.

- **Code that handles a `query_timeout`,** an option of `pg`. When neither the first statement nor the `ROLLBACK` after it is answered in time, such a write rejects with `DRIVER.QUERY_TIMEOUT`. When the first statement was slow, for example because it waited for a lock, that used to be the `cause` of `RUNTIME.TRANSACTION_ROLLBACK_FAILED`. When the server didn't answer the `BEGIN`, the error is the same as before, but the call can take twice the limit, because the driver first tries to roll back.

- **A connection pooler that has not been tried with this.** PgBouncer 1.26 and Supavisor 2.10.6 work. If yours drops the answer to the `BEGIN`, such a write fails with `DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT`, or with `DRIVER.QUERY_TIMEOUT` when `query_timeout` passes first. Its first statement may then have been stored, so wait until the server has finished it, and check the data, before you send the write again. The driver closes the connection. If you gave `postgres()` a single `pg.Client`, it is closed too, and you have to make a new client and a new `db`. To make the driver send the `BEGIN` by itself, as before, give every `pg` client a `query()` of its own. Its rows then come in another form, so reading many rows costs more CPU:

```ts
const pool = new pg.Pool({ connectionString });
pool.on('connect', (client) => {
  client.query = client.query.bind(client);
});
const db = postgres({ contract, pg: pool });
```
