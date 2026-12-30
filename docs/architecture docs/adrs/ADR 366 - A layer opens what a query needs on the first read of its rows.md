---
type: ADR
title: "A layer opens what a query needs on the first read of its rows"
description: "A layer of Prisma ORM that opens something before it passes on the rows of another result, such as a connection, does so on the first read, with `rowsOnFirstRead`. If what it opened has to be closed, that happens once, and the layer learns how the reading ended. The function is public and stands in the framework, as an exception from the rule that the framework gets no new concept and no code only to share it."
x-presents: [POS-39610, POS-68106, POS-80833]
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/packages-and-layering.md"
---

# ADR 366 — A layer opens what a query needs on the first read of its rows

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

## Decision

A query is sent when somebody reads its rows, and not when `query()` or `all()` is called. Between the application and the driver stand several layers of our code, such as the ORM, the SQL runtime and the Supabase client. Some of them have to open something before the query can be sent. The Supabase client, for example, takes a connection for a query with a role, and has to give it back when the application has read the rows:

```ts
import { rowsOnFirstRead } from '@prisma/orm-framework/components/runtime';

// `plan` is the query, and `RoleSession` is a connection that acts as the role.
return rowsOnFirstRead((session: RoleSession) => session.query(plan), {
  open: () => openRoleSession(),
  close: (session, end) => {
    switch (end.outcome) {
      case 'succeeded':
      case 'stopped':
        return session.release();
      case 'failed':
        return session.destroy(end.error);
      default:
        return session.destroy(); // an outcome that a later release adds
    }
  },
});
```

- **A layer of Prisma ORM that opens something for a query and then passes on the rows of another result does so on the first read, with `rowsOnFirstRead`.** The caller gets an `AsyncIterableResult`, which it can loop over or await ([ADR 124](ADR%20124%20-%20Unified%20Async%20Iterable%20Execution%20Surface.md)). If nobody reads it, `open` never runs, so a forgotten query takes no connection. A layer that only has to do something before the query is sent, as the ORM when it compiles its statement, passes no `open`.[^POS-80833]
- **What has to be closed is closed once, when the reading has ended.** A layer passes `close` for this. If other queries use what it opened, too, as with the connection of the MongoDB client, it leaves `close` out. If `open` fails, `close` isn't called. When nothing failed before, the caller gets the error of `close`.[^POS-68106] [^POS-97172]
- **A layer that has to refuse rows while they are read passes `assertCanRead` to the same function,** instead of `open` and `close`. `db.transaction()` does: once the transaction has closed, the rows of its queries can't be read any more.[^POS-14432]
- **The function stands in the framework and is public.** Authors of extensions may use it, too.[^POS-39610]

[^POS-80833]: **POS-80833.** A layer that opens something and then passes on the rows of another result does so on the first read of the rows, with `rowsOnFirstRead`. *Applies to:* every layer of Prisma ORM that opens something for a query, such as a connection, on every database, except one that has to do more and implements `RowSource` itself.
[^POS-68106]: **POS-68106.** If what `rowsOnFirstRead` opened has to be closed, it is closed once, when the reading has ended, and the layer learns how it ended. *Applies to:* every result made with `rowsOnFirstRead` and `close`, on every database, except that the layer learns of a stop, and not that closing the query failed, when the caller awaits the result, a function that it gave to `mapRows` throws, and the rows come from a `RowSource` outside the framework that doesn't pass the caller's function on unchanged to a row source of the framework.
[^POS-97172]: **POS-97172.** The caller gets the first error, and the error of closing only when nothing failed before. *Applies to:* every result made with `rowsOnFirstRead` and `close`, on every database.
[^POS-14432]: **POS-14432.** A layer that has to refuse rows while they are read passes `assertCanRead` to `rowsOnFirstRead`, instead of `open` and `close`. *Applies to:* every layer of Prisma ORM that passes on the rows of another result and opens nothing for them, on every database.
[^POS-39610]: **POS-39610.** `rowsOnFirstRead` is public and stands in the framework, as an exception from the rule that the framework gets no new concept and no code only to share it. *Applies to:* `rowsOnFirstRead` in `components/runtime` of the framework package.

A layer that does more than open something can implement `RowSource` itself. That is the interface of an object that hands over rows one by one or all at once. `StatementRows`, which runs a statement, does so in the framework. Outside it, such a layer costs a loop a promise for each row. [Reading the rows](../subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md#reading-the-rows) has the exact rules.

**How `close` learns the outcome.** It gets `succeeded` after the last row. It gets `stopped` when the caller stopped, or a function that the caller gave to `mapRows` threw.[^POS-72353] Otherwise it gets `failed` with the error, also when closing the query fails after such a stop. One rare case is an exception, in which it gets `stopped` although closing the query failed. All of this has to come together:[^POS-68106]

[^POS-72353]: **POS-72353.** A reading that ends because the caller stopped, or because a function that the caller gave to `mapRows` threw, counts as stopped and not as failed. *Applies to:* the outcome that `close` gets from `rowsOnFirstRead` when closing the query does not fail, on every database.

- The caller awaits the result. In a loop, `close` gets `failed`.
- A function that the caller gave to `mapRows` throws, and closing the query then fails, too.
- The rows come from a `RowSource` outside the framework that doesn't pass the caller's function on unchanged to a row source of the framework. None of ours is like that, but one of an extension can be.[^POS-68106]

A layer could then give a broken connection back.

**An outcome that `close` doesn't know counts as a failure.** A later release may add an outcome, so the type has a member for it ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)). `close` then does the same as after `failed`, but gets no error. In the example, it destroys the connection. That costs one connection that may have been good. To give it back could hand a broken one to the next query.[^POS-88296]

[^POS-88296]: **POS-88296.** A layer that closes what `rowsOnFirstRead` opened, and gets an outcome that it does not know, does the same as after a failure. *Applies to:* every `close` that a layer of Prisma ORM passes to `rowsOnFirstRead`, on every database.

## Why

**Why one function.** If a layer took the connection when `query()` is called, a query that nobody reads would hold it for ever. So the layer has to wait for the first read. The simplest way to do something before the first row is an async generator around the rows. But a generator hands over one row at a time, with several promises for each. Awaiting a result then reads it row by row, even when every row is already in memory. A `RowSource` avoids that, but has to get right what a generator does by itself: overlapping reads, a caller who stops early, and errors in each step.

**Why in the framework.** [The rule on the framework](../../../.agents/rules/never-change-the-framework-domain.mdc) allows no new concept there, and no code only to share it. `rowsOnFirstRead` is an exception, because of what loops cost:

- **When a row needn't be waited for, one call brings it through all layers to the loop,** without a promise for each layer. For this, the framework's row sources ask each other for the next row through a method for loops, whose name is a symbol that the framework doesn't export.[^POS-47498] A layer outside the framework can't have it.
- **What it is worth:** a loop over 500 rows of an ORM call takes about 44% more CPU if `rowsOnFirstRead` stands outside the framework than if it stands inside. This holds for one process without a database. With a database, whose driver takes CPU of its own, the share is smaller.
- **Why the symbol isn't exported instead:** the method is only safe when one reader uses it and waits for each row before it asks for the next. Code that breaks this loses rows without an error. And a layer outside would need more internals beside it, such as the queue for overlapping reads. One function with `open` and `close` is easier to keep and harder to misuse.

[^POS-47498]: **POS-47498.** The method through which the framework's row sources hand a loop its next row without a promise stays internal: its name is a symbol that the framework does not export. *Applies to:* the row sources of the framework package, for every database; a layer outside the framework uses `rowsOnFirstRead` instead.

**The exception rests on the method for loops.** Without it, a loop would be as fast with a `RowSource` in each layer. The rows of an ORM call and of `tx.query()` come from the function for the same reason: a `RowSource` of their own would cost a loop a promise for each row.

**Why it also takes `assertCanRead`.** Without it, `db.transaction()` would need a layer of its own to refuse rows, outside the framework. Loops over many rows in a transaction would then gain nothing.

**The exception is for this one function.** For all other code, the rule holds as it stands, also for code that several families would like to share.[^POS-39610]

## Consequences

- The function is public. So once it is released, it stays for all of Prisma ORM 8, as [what stays compatible](../../oss/versioning.md#what-stays-compatible) requires.
- An extension may go on using a generator around the rows. Awaiting its result then reads row by row.

## Alternatives considered

- **A `RowSource` in each layer that opens something.** It can hand over all rows at once, as well as `rowsOnFirstRead` does. But the SQL runtime, the ORM, which compiles its statement on the first read, the Supabase client and the MongoDB client would each repeat the part that is hard to get right, and none could have the method for loops.
- **The function in the SQL runtime.** The MongoDB client can't import from there, and the method for loops would be out of reach there, too.
- **Open everything when the result is made.** A result that nobody reads would hold a connection.
