---
type: ADR
title: "PostgreSQL gets BEGIN and COMMIT each by themselves"
description: "On PostgreSQL, Prisma sends the `BEGIN` of a transaction by itself and waits for the answer before it sends the first statement. `COMMIT` goes by itself after the last answer. This also holds for the transaction that the ORM client opens for its own write, although sending `BEGIN` together with the first statement would save a round trip: if the `BEGIN` got lost on the way, a part of the write could be stored, and in some cases nobody would be told."
x-presents: [POS-48901, POS-83455]
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/databases/postgresql.md"
---

# ADR 363 — PostgreSQL gets BEGIN and COMMIT each by themselves

**Status:** Accepted
**Date:** 2026-12-30
**Domain:** Runtime / Adapters / Targets
**Related:** [ADR 164 — Repository Layer](ADR%20164%20-%20Repository%20Layer.md) (which writes of the ORM run in a transaction), [ADR 337 — A SQL driver does not resend a statement after its connection fails](ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)

## At a glance

An application creates an order with an item:

```ts
await db.orm.public.Order.create({
  id: 1,
  items: (items) => items.create([{ id: 10, product: 'Tea' }]),
});
```

The ORM client needs two statements for this. It runs them in a transaction of its own, so that the order is never stored without its item. On PostgreSQL, the application therefore waits for the server four times: for `BEGIN`, for the `INSERT` of the order, for the `INSERT` of the item, and for `COMMIT`. With a database that is 10 ms away, that is about 40 ms of waiting.

The first wait looks unnecessary. Prisma could send `BEGIN` in one message with the first `INSERT`, and wait once for both. It doesn't, because the `BEGIN` could get lost on the way. The order would then be stored at once, outside any transaction. If the item failed after that, a `ROLLBACK` could not remove the order.

## Decision

**On PostgreSQL, Prisma sends `BEGIN` by itself, and waits for the server's answer before it sends the first statement.** This holds for `db.transaction()`, for a transaction that the application starts on a connection, and for one that the ORM client opens for its own write.[^POS-48901]

**Prisma sends `COMMIT` by itself, too, after the server has answered the last statement.**[^POS-83455]

The question arises only on PostgreSQL. Prisma's drivers for MySQL and MariaDB [don't allow several statements in one message](../../../packages/3-targets/mysql/1-mysql/3-driver/src/core/connection-options.ts), so that nothing can turn one statement into several. SQLite runs in the application's own process, so there is no round trip to save.

## Why

**Prisma can't make sure that a `BEGIN` sent with the first statement arrives.** PostgreSQL itself treats the two correctly: if the `BEGIN` fails, it skips the statement behind it. But other code can stand between Prisma and PostgreSQL:

- **Code in the application that replaces `query()` of `pg`,** the library with which Prisma's PostgreSQL driver talks to the server. Tracing tools do this, and so do subclasses of its `Client`. Such code may build a new query from the one that it gets, and leave out the `BEGIN` that it doesn't know about.
- **A connection pooler** that takes the message apart. PgBouncer and Supavisor passed it on correctly when we tried them, but there are others.
- **A later version of `pg`** that sends the two in another way. The application chooses its version.

A `BEGIN` that goes by itself has none of these problems. If it doesn't arrive, no answer to it comes, and Prisma sends no statement of the transaction.

**If a `BEGIN` sent with the first statement is lost, it is hard to know what is stored.** Often the server's answers show the loss, and the driver can fail the write and say that the order may be stored. But if the connection breaks before any answer arrives, nothing shows it. The application gets only the error of the lost connection, although the order may be there without its item. We [built and tested this](https://github.com/prisma/orm/pull/31735). Each review found another rare case in which the application was told something wrong, or nothing.

**It could also end a transaction of the application.** An application can give Prisma a `pg.Client` of its own, and have a transaction open on it. Say PostgreSQL has aborted that transaction because of an error, and then an ORM write runs on the same client. PostgreSQL refuses the `BEGIN`. When the `BEGIN` goes by itself, the driver knows from this answer that it has started nothing, and sends nothing more. The application's `COMMIT` then stores nothing, which is right. When the `BEGIN` went with a statement, our implementation cleaned up with a `ROLLBACK`, and so ended the application's transaction. The application didn't notice: its next `INSERT` was stored alone, and its `COMMIT` succeeded.

**What it would save is one round trip for each such write.** We measured the creation of an order with three items, which go in one `INSERT`:

| Round trip to the database | `BEGIN` by itself | `BEGIN` with the first statement |
| --- | --- | --- |
| 10 ms | 43.9 ms | 33.3 ms |
| 1 ms | 11.0 ms | 8.7 ms |

The CPU time of the application would fall by about 3%. A write of a single statement needs no transaction and would gain nothing. An order without its items costs a user more than these milliseconds.

**`COMMIT` decides what an error means.** If the connection is lost during a statement, nothing of the transaction is stored. If it is lost during `COMMIT`, the application can't know whether the transaction is stored. If Prisma sent `COMMIT` together with the last statement, this would also be so for a connection that is lost during that statement, for example while it waits a minute for a lock.

## Consequences

- An ORM write of several statements needs two more waits than it has statements.
- An application that needs fewer round trips can bring the application closer to its database, or write one SQL statement by hand that does all the work.

## Alternatives considered

- **Send `BEGIN` together with the first statement,** when the ORM client opens the transaction itself. It saves a round trip, for the risks above.
- **Send `COMMIT` together with the last statement.** It saves another round trip, and makes the error of a lost connection say less.
- **Hold `BEGIN` back until the first query, and then send it by itself,** as Active Record does. It waits for the answer before it sends the query, so it runs none of the risks above. What it saves is [the `BEGIN` and `COMMIT` of a transaction in which no query comes](https://github.com/rails/rails/pull/32647). And once somebody has taken the raw connection, it holds `BEGIN` back no longer, because it can't know what they do with it. For the ORM client's own write this would save nothing, because a statement always follows.
- **One statement for the whole write,** `WITH … INSERT … INSERT`. It needs one round trip and no transaction. But the parts of one statement don't see the rows that the others add. So a policy for row-level security that allows an item only if its order is visible refuses the item.
