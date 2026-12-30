---
type: ADR
title: "A SQL driver does not resend a statement after its connection fails"
description: "If a connection fails or an answer takes too long, no SQL driver sends the statement again, because the server may have run it already. The caller gets the error, and an application that wants a retry repeats its own unit of work. Instead, a driver with a pool checks a connection that sat idle before it uses it, and this can't be switched off. MongoDB's driver does resend, by its own protocol."
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/databases.md"
  - "/design/subjects/declined-features.md"
---

# ADR 337 — A SQL driver does not resend a statement after its connection fails

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-11-27
**Domain:** Adapters / Targets
**Related:** [ADR 159 — Driver Terminology and Lifecycle](ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md) (how a driver ensures a connection is its own choice), [ADR 210 — Prepared Statements](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) (the one statement a driver sends again: a re-prepare after the server lost a prepared statement), [ADR 003 — One Query One Statement](ADR%20003%20-%20One%20Query%20One%20Statement.md), [Project intent](../../design/purpose.md) ("No hidden extra round-trips, fallbacks or guesses"), [Adapters & Targets](../subsystems/5.%20Adapters%20&%20Targets.md)

## At a glance

An application hands its own pool to the client. The process pauses, as a platform that pauses idle instances does, and the pool's one connection dies while idle. Nothing tells the process, so the pool still lists the connection as idle.

```ts
const pool = new pg.Pool({ connectionString, max: 1 });
const db = postgres({ contract, pg: pool });

await db.orm.public.User.select('id').all(); // the pool now holds one idle connection

// The process pauses; the connection dies while idle.

await db.orm.public.User.select('id').all(); // works
```

The second read works because the driver checks the idle connection before it sends the read. The check fails, so the driver evicts the connection, takes a new one, and sends the read on that. The read is sent once.

If the connection dies after the read was sent, the driver does not send the read again. The caller gets a `SqlConnectionError`. An application that wants a retry retries its own unit of work:

```ts
import { SqlConnectionError } from '@prisma/orm-family-sql/errors';

async function readUsersWithOneRetry() {
  try {
    return await db.orm.public.User.select('id').all();
  } catch (error) {
    if (!SqlConnectionError.is(error) || error.transient !== true) throw error;
    return await db.orm.public.User.select('id').all();
  }
}
```

Here the work is a read, which the application knows is safe to run twice. For a write, only the application can say whether a second run is safe.

## Decision

**A SQL driver does not resend a statement after its connection fails.** This covers every statement a caller sent, read or write, inside or outside a transaction.

**The same holds when the connection lives and only the wait for the answer ended,** as when `pg`'s `query_timeout` passes, and when a cursor fails. The driver does not try the statement again without a cursor. The caller gets the error, and a write may have been stored. The one statement that a driver does send again is a prepared statement that failed because the server no longer has it, or because a plan is out of date, and only if it can't have committed anything ([ADR 210](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md)).

**The PostgreSQL driver runs no more statements of a caller on a connection when the start or the end of an outermost transaction got no answer, or when the server refused its `ROLLBACK`.** It cannot tell whether the transaction is open. A later write could be reported as done and never be committed.

```ts
const db = postgres({ contract, pg: new pg.Client({ connectionString, query_timeout: 1_000 }) });

await db.transaction(async (tx) => {
  await tx.orm.public.User.create(alice);
}); // rejects: the COMMIT was not answered within a second. Alice may be stored.

await db.orm.public.User.create(bob); // rejects with DRIVER.NOT_CONNECTED, and is not sent
```

This client has only one connection, so the application has to create a new client. With a pool, the driver takes another connection for Bob.

One case differs. When the ORM creates an order with its items, the PostgreSQL driver may send the `BEGIN` together with the `INSERT` of the order ([ADR 363](ADR%20363%20-%20A%20driver%20may%20send%20BEGIN%20together%20with%20the%20first%20statement%2C%20and%20COMMIT%20goes%20by%20itself.md)). If that `INSERT` waits for a lock until `query_timeout` passes, the `BEGIN` has no answer either, although the connection may be fine. So the driver sends a `ROLLBACK`, and nothing else. When the server confirms it, no transaction is open, and the connection stays in use. Otherwise the driver closes it.

What to use instead:

- **A pooled driver checks an idle connection before it uses it.** It confirms that a pooled connection which sat idle is alive before it sends a caller's statement on it. The pooled Postgres driver does this itself, on a connection idle for a second or more. The MySQL and MariaDB drivers do it through their connector, which checks a connection idle for over 500 ms by default.
- **An application that wants a retry retries its own unit of work.** Only the application knows whether a statement that may have run is safe to run again.

The record is scoped to SQL drivers. The MongoDB driver resends reads and writes by its own protocol (`retryReads`, `retryWrites`), which the MongoDB server makes safe, and this record does not change that.

## Why

A connection can fail after the statement reached the server. The server may have run it, committed it, or be running it still. The driver cannot tell which. Sending it again can insert a row twice, charge twice, or run a migration step twice. SQLAlchemy's documentation says of this case that "data is silently lost" when a pool retries.

A check before use removes most of the failures that a resend would hide, without that risk. The common failure is a connection that died while idle: a paused process, or a NAT or load balancer that dropped the connection with no FIN or RST reaching the client. A pool keeps such a connection as idle until the process writes to it. Checking it before the caller's statement finds it dead while nothing of the caller's has been sent.

What the check does not cover still fails with `SqlConnectionError`: a connection that dies between the check and the statement, or while a statement runs.

## How this fits the project intent

The [project intent](../../design/purpose.md) promises "no hidden extra round-trips, fallbacks or guesses", and [ADR 003](ADR%20003%20-%20One%20Query%20One%20Statement.md) promises one statement per query.

The check does not break that promise. It is driver behaviour that manages connection state in direct response to what the user asked for. The user wants to send a query, and the extra round trip makes sure that a connection whose state cannot be trusted still works before the query goes out on it. What the project intent forbids is the framework adding round trips for purposes other than the user's own.

This record accepts the check on these terms:

- **It is at most one extra round trip for each connection the driver takes, and it is documented.** Usually that is one per request; a request that finds dead connections pays one for each it checks. A connection used within the last second by both the wall clock and the monotonic clock is used without one, so a busy application pays nothing; a clock that moved backwards forces a check, and a connection last used before another connection's failed check started is evicted without one. The Postgres driver's README describes it and lists every statement the driver sends that the user did not write.
- **It sends no user statement twice.** The caller's statement is compiled to one statement, as ADR 003 says, and is sent once, whatever the check finds.
- **Taking another connection happens before any user statement is sent.** The caller asked for its statement to run on a live connection, and that is what it gets. The driver does not fall back to a second attempt after the caller's statement failed; that is the resend this record declines.

## Prior art

| Project | Check on checkout | Resends a statement |
| --- | --- | --- |
| pgx (Go) | Default on: ping if idle over 1 s | Only when zero bytes were written |
| HikariCP | Default on: if idle over 500 ms, limit 5 s | No |
| MariaDB Node connector | Default on: ping if idle over 500 ms, limit 250 ms | No |
| PgBouncer | Empty query if idle over 30 s | No |
| Rails ActiveRecord | Default on: `;` if idle over 2 s, unless the first statement is safe to repeat | Only statements marked safe to repeat |
| SQLAlchemy | Opt-in ping; a failure also invalidates older pooled connections | No |
| Django, psycopg pool | Opt-in | No |
| Drizzle, Kysely, Knex, Sequelize, TypeORM, Prisma 7 pg adapter, node-postgres, postgres.js | No | No |

## Consequences

- A request no longer fails, or waits with no limit, because the pool handed the driver a connection that died while it sat idle for a second or more.
- A connection that died silently and is used again within the second is not checked, unless a clock moved backwards or an earlier failed check already evicts it, so the caller's statement still fails, or waits with no limit. The one second is a known limit: it is what keeps a busy application from paying for a check.
- A busy application pays nothing: a connection used within the last second, by both clocks, is used without a check. A clock that moved backwards forces a check, and a connection last used before another connection's failed check started is evicted without one.
- A connection that fails between the check and the statement still fails that statement. The application sees it as `SqlConnectionError` and decides what to do.
- The Postgres driver's README lists each statement the driver sends on its own account, so the extra round trips are documented and bounded.
- A check can time out on a healthy connection, for example behind a transaction-mode pooler that is out of server connections, or when the process's event loop is blocked for longer than the time limit. The driver then evicts that connection and the older idle ones, which costs reconnects and up to the time limit in latency, never a wrong result.
- Reopen this decision if plans gain a way to mark a statement as safe to repeat, which would make the Rails approach below possible without a promise from each author, or if the check before use proves too costly or too weak on a platform we support.

## Alternatives considered

- **Resend once on a fresh connection.** It hides more failures, but it runs a statement twice whenever the first attempt reached the server. The driver cannot know whether it did.
- **Resend only statements marked safe to repeat**, as Rails does. It needs a way to mark a statement, and every mark is a promise the author must keep correct as the statement changes. The check before use already covers the case that matters most, with no marking.
- **An opt-in check.** The failure it prevents hits an application the first time a platform pauses it, before anyone knows to turn the check on. The check costs nothing on a busy connection, so it is on for every pooled connection, with no option.
- **The check in pg-pool's `verify` hook.** pg-pool runs `verify` only for a connection it has just opened, never for one it hands out again from idle, which is the one that can be dead.
