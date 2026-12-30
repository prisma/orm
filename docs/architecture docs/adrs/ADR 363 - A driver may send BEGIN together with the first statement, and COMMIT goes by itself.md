---
type: ADR
title: "A driver may send BEGIN together with the first statement, and COMMIT goes by itself"
description: "With `postgres()` and `supabase()`, the transaction that the ORM opens for its own write can send its `BEGIN` together with the first statement, which saves a round trip. A driver does so only if the caller asks for it, and only if no other code stands between it and the connection, such as a tracing library that patches `pg`. `COMMIT` always goes by itself, and `db.transaction()` sends its `BEGIN` at once."
x-presents: [POS-66692, POS-28404, POS-36633, POS-37351, POS-79570, POS-88326]
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/databases/postgresql.md"
  - "/design/subjects/queries.md"
---

# ADR 363 — A driver may send BEGIN together with the first statement, and COMMIT goes by itself

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-27
**Domain:** Adapters / Targets
**Related:** [ADR 003 — One Query One Statement](ADR%20003%20-%20One%20Query%20One%20Statement.md), [ADR 271 — The runtime middleware observes a tree of activities](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) (what middleware sees of a transaction), [ADR 326 — A nested transaction is a savepoint](ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md), [ADR 337 — A SQL driver does not resend a statement after its connection fails](ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)

## At a glance

An application creates an order with an item. The ORM needs two statements for it, so it runs them in a transaction of its own:

```ts
await db.orm.public.Order.create({
  id: 1,
  items: (items) => items.create([{ id: 10, product: 'Tea' }]),
});
```

On PostgreSQL, with a client made by `postgres()` or `supabase()`, the application waits for the server's answer three times:

| Wait | What the client sends |
| --- | --- |
| 1 | `BEGIN`, and with it the `INSERT` of the order |
| 2 | the `INSERT` of the item |
| 3 | `COMMIT` |

With a `BEGIN` that goes by itself, it waits four times. That is so when the first statement is read through a cursor, and in an application with a tool that patches `pg`, such as OpenTelemetry's or Datadog's tracing.

## Decision

**A driver may hold a `BEGIN` back: `beginTransaction()` resolves before the `BEGIN` is sent, and the driver sends it together with the transaction's first statement.**[^POS-28404] It does so only when the caller asks for it. The ORM asks for it, and only for a transaction that it opens for its own write.[^POS-66692] A driver that doesn't know the request sends the `BEGIN` at once.

[^POS-28404]: **POS-28404.** A driver may send the `BEGIN` of a transaction together with its first statement, if the caller of `beginTransaction()` has asked for it. *Applies to:* every SQL driver.
[^POS-66692]: **POS-66692.** The ORM asks the driver to send the `BEGIN` together with the first statement. *Applies to:* every transaction that the ORM opens for a write of its own, on every SQL database.

**`COMMIT` is always sent by itself,** after the last statement has been answered.[^POS-79570]

[^POS-79570]: **POS-79570.** `COMMIT` must be sent by itself, after the last statement has been answered. *Applies to:* every transaction on every SQL database.

`db.transaction()` and a transaction that the application starts by hand send their `BEGIN` at once.[^POS-88326]

[^POS-88326]: **POS-88326.** The `BEGIN` must be sent at once, before the first statement. *Applies to:* every transaction that the application starts, with `db.transaction()` or by hand, on every SQL database.

**A driver joins the two only when no code but the database client's own stands between it and the socket.** In doubt, the `BEGIN` goes by itself.[^POS-37351]

[^POS-37351]: **POS-37351.** A driver must send the `BEGIN` by itself if code other than that of the database client stands between the driver and the connection, or if the driver cannot tell. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.

## Why

Without this, a write of several statements waits for the server once more than it has to. Creating the order above would take four round trips instead of three, and each one also costs CPU in the application. The user didn't ask for the transaction. Prisma opens it so that a failure halfway doesn't leave an order without its items, so its cost is Prisma's to keep low.

**It is safe because of how PostgreSQL handles an error.** In its [protocol](https://www.postgresql.org/docs/current/protocol-flow.html#PROTOCOL-FLOW-EXT-QUERY), the client marks the end of a group of statements with a message called `Sync`. When a statement in the group fails, the server skips the rest up to the `Sync`. The driver puts one `Sync` after both statements. So if the `BEGIN` fails, the `INSERT` behind it doesn't run.

**The caller has to ask, because it then learns later that the database is gone.** In `db.transaction()`, the application's callback runs between the `BEGIN` and the first statement. It may charge a card there, and it should not get that far when the database can't be reached. In the ORM's own transaction, no callback of the application runs in between, only what runs before every statement: middleware hooks and the codecs that encode the values. They never know whether the database will answer.

**`COMMIT` is another matter, because it decides what an error means.** When a connection is lost during a statement, the caller knows that nothing was stored. When it is lost during the `COMMIT`, nobody knows. If the `COMMIT` travelled with the last statement, a connection lost during that statement would leave it open too. A last statement that waits a minute for a lock would then be a minute of uncertainty instead of a moment. Joining the `BEGIN` has no such price as long as both reach the server together and the server follows the protocol: a transaction that never committed stored nothing. For a pooler that breaks it, see the last case under "How the parts work together".

**Tools that patch the database client could separate the two.** Tracing libraries replace the `query()` method of `pg`'s class, and some applications do. Such a patch may build a new query from the one it is given, and that one lacks the `BEGIN`. The first statement is then stored on its own: an order without its items. Trying a patch out first doesn't help. One that passed on a `BEGIN` unchanged rebuilt the next query because it had parameters, and an order was stored without its item. The [tests of the driver](../../../packages/3-targets/postgres/3-driver/test/driver.held-begin.replaced-query.real-postgres.integration.test.ts) have such patches. So applications with such a tool don't gain anything from this decision. That is the price for never storing a write in part.

## How the parts work together

Take the order with its item again.

- **The ORM asks for a transaction, and gets it before anything is sent.** The driver sends the `BEGIN` with the `INSERT` of the order. If something else has to be sent on that connection first, the `BEGIN` still goes before it.[^POS-57074] When nothing is ever sent, the `BEGIN` isn't either, and `commit()` and `rollback()` have nothing to send.
- **The transaction can't start,** for example because the connection is lost. The create fails with that error, and nothing is stored. The application doesn't get an error about a failed rollback, because there was nothing to roll back. The driver accepts nothing more on the connection,[^POS-62801] and the runtime closes it.
- **The transaction is ended, or its connection released, before its first statement.** A statement that is sent on it afterwards is refused, because it would run without the `BEGIN`.[^POS-53059]
- **The first statement takes longer than `query_timeout`,** for example because another transaction has locked the row. Then the `BEGIN` has no answer either. The driver accepts only a `ROLLBACK`, and closes the connection unless the server confirms it.[^POS-37158] Nothing is stored in either case, because nothing was committed, unless the `BEGIN` got lost as in the next case. When a `BEGIN` that went by itself gets no answer, the driver closes the connection instead ([ADR 337](ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)). Here that would close it whenever a first statement is slow, and a client with a single connection could not be used any more.
- **The `BEGIN` gets lost on the way,** for example in a connection pooler that passes on only the `INSERT`. The server then stores the order at once, outside any transaction, and no rollback can remove it. The driver notices it by the answers: the one to the `BEGIN` is missing, or there is another one that PostgreSQL wouldn't give. That holds also when they come after `query_timeout`. The create fails with an error which says that the order may be stored, and the driver closes the connection.[^POS-81363] Middleware is told `unknown` as the outcome of the transaction and its first statement ([ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)).[^POS-84630] As long as no answer has come at all, for example because the connection is lost, the driver can't notice anything. It then takes it that the `BEGIN` arrived together with the `INSERT`, so that nothing is stored without a `COMMIT`, and middleware is told `rolled-back`.[^POS-71760]

[^POS-57074]: **POS-57074.** A driver that holds a `BEGIN` back must send it before anything else that it sends on the same connection. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.
[^POS-62801]: **POS-62801.** If a `BEGIN` that went with the first statement fails, the driver must reject that statement with the error of the `BEGIN`, and accept nothing more on the connection. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.
[^POS-53059]: **POS-53059.** If a transaction ends, or its connection is released, before its `BEGIN` was sent, the driver must refuse every later statement on that transaction. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.
[^POS-37158]: **POS-37158.** If the wait for a `BEGIN` that went with the first statement ends without an answer, the driver must accept only a `ROLLBACK`, and must close the connection unless the server confirms it. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.
[^POS-81363]: **POS-81363.** If the answers to a `BEGIN` and the first statement that went with it leave open whether the statement ran outside the transaction, the driver must fail the write and close the connection. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.
[^POS-84630]: **POS-84630.** If the answers to a `BEGIN` and the first statement that went with it leave open whether the statement ran outside the transaction, middleware must be told `unknown` as the outcome of the transaction and of that statement. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.
[^POS-71760]: **POS-71760.** If the connection is lost, or the wait for the `ROLLBACK` ends, before the server has given any answer to a `BEGIN` and the first statement that went with it, middleware must be told `rolled-back` as the outcome of the transaction and of that statement. *Applies to:* every SQL driver that can send the `BEGIN` together with the first statement.

The ORM's request and the driver's report that a transaction didn't start are properties under registered symbols (`Symbol.for`), because the ORM, the runtime and the driver are published in separate packages. [`SqlConnection.beginTransaction`](../../../packages/2-sql-family/4-lanes/relational-core/src/ast/driver-types.ts) describes both.

## How this fits the project intent

The [project intent](../../design/purpose.md) promises "no hidden extra round-trips, fallbacks or guesses". This removes a round trip and adds none. The driver does have to tell whether somebody has patched `pg`, and `pg` doesn't say so. If it takes `pg`'s own code for a patch, that costs a wait, because the `BEGIN` goes by itself. If it took a patch for `pg`'s own code, an order could be stored without its item. So it sends the two together only when it recognizes the code as `pg`'s own. In doubt, it sends the `BEGIN` by itself,[^POS-37351] as it does for `db.transaction()`. The driver's README says how it recognizes `pg`'s code, and how to switch the joining off.

## Who does it

- **The PostgreSQL driver** has the option `beginWithFirstStatement`, which is off by default. `postgres()` and the Supabase client switch it on.[^POS-36633] `postgresServerless()` does not, because it has not been tried behind Cloudflare Hyperdrive.[^POS-39968]
- **The MySQL and MariaDB drivers** send the `BEGIN` at once and ignore the request. MySQL and MariaDB take several statements in one message only when the connection [allows that for every statement](https://dev.mysql.com/doc/c-api/8.4/en/c-api-multiple-queries.html). Our driver [keeps it off](../../../packages/3-targets/mysql/1-mysql/3-driver/src/core/connection-options.ts), so that nothing can turn one statement into several. **The SQLite driver** has no round trip to save.
- **Some statements never take the `BEGIN` along,** such as one that is read through a cursor. The `BEGIN` then goes by itself just before them. The [driver's README](../../../packages/3-targets/postgres/3-driver/README.md#a-begin-together-with-the-first-statement) lists them, and says how the driver recognizes a patched `pg`.

[^POS-36633]: **POS-36633.** The option `beginWithFirstStatement` is on. *Applies to:* clients created with `postgres()` or `supabase()`.
[^POS-39968]: **POS-39968.** The option `beginWithFirstStatement` is off. *Applies to:* the PostgreSQL driver by default, and `postgresServerless()`.

## Consequences

- An ORM write of several statements takes one round trip less when its first statement can take the `BEGIN` along and no tool has patched `pg`.
- When the transaction can't start, middleware sees the first statement start and fail, and not only the transaction. The time of that statement includes the `BEGIN`.
- Every place in the PostgreSQL driver that sends something has to send a held `BEGIN` first.[^POS-57074]
- A connection pooler between the client and the server has to treat a group of statements as PostgreSQL does. Behind one that doesn't, such writes fail, and the first statement of each may have been stored. An application can make the driver send the `BEGIN` by itself;[^POS-83125] the driver's README says how.
- The question of the `COMMIT` can be opened again if the ORM can ask the server, after a lost connection, whether its transaction was committed. PostgreSQL has a function for that, [`pg_xact_status()`](https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-SNAPSHOT), but the caller needs the transaction's id beforehand.

[^POS-83125]: **POS-83125.** An application can make the driver send every `BEGIN` by itself. *Applies to:* clients created with `postgres()` or `supabase()`.

## Alternatives considered

- **Join the `COMMIT` to the last statement as well.** It saves another round trip, and makes errors say less, as described above.
- **One statement for the whole write,** `WITH … INSERT … INSERT`. It needs one round trip and no transaction. But PostgreSQL then treats the user's tables differently: a row-level security policy that allows an item when its order is visible refuses the item, triggers run at another time, and a table with a rewrite rule (`CREATE RULE`) can refuse the statement. A contract doesn't list every policy, trigger and rule that a database has.
- **Find out with a separate `BEGIN` whether a patch gets in the way,** and join afterwards. That would keep the gain for applications with a tracing library. But it shows only what the patch does with that one `BEGIN`, as described above.
- **Hold the `BEGIN` back for `db.transaction()` too.** Its callback would run before anybody knows whether the database can be reached.
