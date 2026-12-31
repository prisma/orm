---
type: ADR
title: "Prisma waits for the answer to BEGIN before it sends the first statement"
description: "On PostgreSQL, Prisma sends the `BEGIN` of a transaction, waits for the server's answer, and only then sends the first statement. Without the wait, a transaction would take one round trip less. But other code can stand between Prisma and the server, such as a function that replaces `query()` of `pg`, or a connection pooler. If the `BEGIN` got lost or came late there, an order could be stored without its items, and Prisma could report the transaction as rolled back."
x-presents: [POS-60032]
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/databases/postgresql.md"
---

# ADR 363 — Prisma waits for the answer to BEGIN before it sends the first statement

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

**Status:** Accepted

## At a glance

An application creates an order with two items:

```ts
await db.orm.public.Order.create({
  id: 1,
  items: (items) =>
    items.create([
      { id: 10, product: 'Tea' },
      { id: 11, product: 'Cup' },
    ]),
});
```

The ORM client sends two statements for this, one for the order and one for its items. It runs them in a transaction, so that the order is never stored without its items. On PostgreSQL, Prisma sends the following, and waits for the answer to each line before it sends the next:

```text
BEGIN
INSERT the order
INSERT the items
COMMIT
```

The first wait looks unnecessary, because the answer to `BEGIN` holds nothing that the `INSERT` needs. If Prisma skipped it, this write would take one round trip less. But other code can stand between Prisma and PostgreSQL, and delay the `BEGIN` or lose it. Without the wait, PostgreSQL could then store the order at once, outside a transaction, and no `ROLLBACK` could remove it when the items fail.

## Decision

**On PostgreSQL, Prisma sends `BEGIN`, waits for the server's answer, and only then sends the first statement of the transaction.** This holds for every transaction that Prisma opens there, for example when the application calls `db.transaction()`, or when the ORM client opens one for a write of several statements. Prisma's PostgreSQL driver package sends the `BEGIN` and waits.[^POS-60032]

[^POS-60032]: **POS-60032.** On PostgreSQL, Prisma must wait for the server's answer to `BEGIN` before it sends the first statement of the transaction. *Applies to:* Every transaction that Prisma opens on PostgreSQL, such as one that the application starts with `db.transaction()`, or one that the ORM client opens for a write of several statements.

## Why

### Other code can stand between Prisma and PostgreSQL

Prisma doesn't write to the database connection itself. It hands each statement to the `query()` function of `pg`, the PostgreSQL driver for Node.js, and from there on it can't see what happens to it:

- Tracing libraries replace `query()` by a function of their own, as [OpenTelemetry's](https://github.com/open-telemetry/opentelemetry-js-contrib/tree/instrumentation-pg-v0.80.0/packages/instrumentation-pg) does. An application can do the same, or give Prisma a client that it has made itself.
- A connection pooler, a server that shares a few database connections among many clients, takes the statements and passes them on.

Only the server's answer shows that the `BEGIN` has arrived. If Prisma waits for it, a late `BEGIN` only makes the write slower. If the `BEGIN` gets lost and nothing else answers in its place, or if the server refuses it, Prisma sends no statement.

### We tried two ways without the wait, and both could store an order without its items, unnoticed

**Two calls of `query()`, one right after the other.** `pg` can send the second statement without waiting for the answer to the first, which it calls pipelining. But say the application has replaced `query()` by a function that looks something up before it passes a statement on. If the lookup takes longer for the `BEGIN`, the `INSERT` overtakes it:

```text
INSERT the order    no transaction is open, so the order is stored at once
BEGIN
INSERT the items    fails, for example because an id is already taken
ROLLBACK            removes nothing, because the order was stored before the BEGIN
```

The application gets only the error about the items, and Prisma tells middleware that the transaction was rolled back. But the order is there. The `INSERT` also runs if the `BEGIN` gets lost, or if the server refuses it.

**One call of `query()` that sends both.** Here nothing can overtake, but the `BEGIN` can get lost. For example, a function that replaces `query()` makes a new query from the `INSERT`, and leaves out the `BEGIN` that came with it. The order is then stored outside a transaction, too. If the answers arrive, they show that the `BEGIN` is missing, and Prisma can at least warn that the order may be stored. If the connection breaks before that, nothing shows it. Prisma then reports a rollback, because PostgreSQL undoes an open transaction when its connection breaks. If the server refuses the `BEGIN`, it skips the `INSERT` behind it, so here nothing is stored.

To compare them with the wait, we put a program between Prisma and PostgreSQL that dropped the `BEGIN`, made the server refuse it, dropped, repeated or added answers, or cut the connection. Prisma with the wait and the two ways without it went through the same 152 cases. This is how often the order was stored without its items:

| | In all | Of these, without a warning that the order may be stored |
| --- | ---: | ---: |
| Prisma waits for the answer to `BEGIN` | 0 | 0 |
| Two calls, one right after the other | 28 | 16 |
| One call that sends both | 16 | 8 |

The `INSERT` that overtakes the `BEGIN` isn't among these cases. We tried it separately, with the result above. No case dropped the `BEGIN` and faked a successful answer to it, because the wait doesn't help against that either. And we haven't seen a pooler lose a `BEGIN`: PgBouncer and Supavisor passed on the single call correctly.

Both ways did save the round trip. If one takes 10 ms, an order with three items, which go in one `INSERT`, took about 34 ms instead of 45 ms.

### Active Record waits, too

Active Record, the ORM of Rails, is in the same position as Prisma. It sends its statements through a driver, the `pg` gem, that applications can also reach directly. It also [sends `BEGIN` alone](https://github.com/rails/rails/blob/v8.1.4.1/activerecord/lib/active_record/connection_adapters/abstract/transaction.rb#L470) and waits for the answer before it sends the first statement.

Only the moment differs. Active Record delays the `BEGIN` until the first statement is due, so that a transaction without statements sends nothing. If the application has asked for the driver's own connection, on which it can send statements that Active Record doesn't see, the `BEGIN` isn't delayed. Either way, a transaction with statements waits as often as in Prisma.

[Drizzle](https://github.com/drizzle-team/drizzle-orm/blob/0.45.4/drizzle-orm/src/node-postgres/session.ts#L257) and [Kysely](https://github.com/kysely-org/kysely/blob/v0.29.10/src/dialect/postgres/postgres-driver.ts#L95), two TypeScript libraries that use the same `pg` as Prisma, also wait for the answer to `BEGIN`.

### The drivers pgjdbc and Npgsql don't wait, and accept a smaller risk than Prisma would have

pgjdbc, the PostgreSQL driver for Java, and Npgsql, the one for .NET, send `BEGIN` right before the first statement and don't wait in between. They write to the connection themselves, so no code of the application can delay or drop the `BEGIN`.

A risk remains for them, too: if the server refuses the `BEGIN`, or a pooler loses it, the statement behind it still runs. They look at the answer afterwards. If the server refused the `BEGIN`, [pgjdbc reports an error](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.15/pgjdbc/src/main/java/org/postgresql/core/v3/QueryExecutorImpl.java#L755), and [Npgsql closes the connection](https://github.com/npgsql/npgsql/blob/v11.0.0/src/Npgsql/Internal/NpgsqlConnector.cs#L1524). Prisma would have this risk, too, and in addition that of code that replaces `query()`. And not every driver that writes to the connection itself accepts the risk: [asyncpg](https://github.com/MagicStack/asyncpg/blob/v0.32.0/asyncpg/transaction.py#L146) for Python and [sqlx](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/transaction.rs#L37) for Rust wait.

## Consequences

- Each transaction with statements takes one round trip more than it would without the wait. A write that needs only one statement runs without a transaction, and doesn't have this wait.
- Because Prisma waits, code that replaces `query()` can delay a statement without harm. It only has to pass on each statement, and the server's answer to it.
- If PostgreSQL could be told to refuse a statement when no transaction is open, the reason for the wait would fall away. A lost `BEGIN` would then lead to an error, and not to an order without its items.

## Alternatives considered

- **Leave out the wait only if nothing stands in between.** Prisma can often notice that `query()` was replaced, but not what a connection pooler does. And applications with a tracing library would gain nothing.
- **Delay `BEGIN` until the first statement, as Active Record does, and then wait.** This is as safe, but it saves time only for a `db.transaction()` that sends no statement.
- **Write the order and its items in one SQL statement,** `WITH … INSERT … INSERT`. This needs no `BEGIN`, and [ADR 164](ADR%20164%20-%20Repository%20Layer.md) prefers it where it is possible. This decision is about the writes that go out as several statements. One statement can't replace the transaction everywhere, because the parts of one statement don't see the rows that the others add. For example, if a policy for [row-level security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) allows an item only when its order is visible, PostgreSQL refuses the items.
