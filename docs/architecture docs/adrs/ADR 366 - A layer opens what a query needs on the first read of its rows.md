---
type: ADR
title: "A layer opens what a query needs on the first read of its rows"
description: "A layer that opens something before it passes on the rows of another result, such as a connection, does so on the first read, with `rowsOnFirstRead`. What it opened is closed once, and it learns how the reading ended. The function is public and stands in the framework, as an exception from the rule that the framework gets no new concept and no code only to share it."
x-presents: [POS-39610, POS-68106, POS-80833]
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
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
  close: (session, end) =>
    end.outcome === 'failed' ? session.destroy(end.error) : session.release(),
});
```

- **A layer that opens something and then passes on the rows of another result does so on the first read, with `rowsOnFirstRead`.** The caller gets an `AsyncIterableResult`. If nobody reads it, `open` never runs, so a forgotten query takes no connection.[^POS-80833]
- **What was opened is closed once, when the reading has ended.** `close` learns the outcome: `succeeded`, `stopped` or `failed`. When every row was read and only `close` fails, the caller gets that error. In one case, the outcome hides that closing the query failed: the caller awaits the result, a function that they passed to `mapRows` throws, and the rows come from a `RowSource` outside the framework, such as those of an ORM call or of `tx.query()`. `close` then learns `stopped`.[^POS-68106]
- **The function stands in the framework and is public.** Authors of extensions may use it, too.[^POS-39610]

[^POS-80833]: **POS-80833.** A layer that opens something and then passes on the rows of another result does so on the first read of the rows, with `rowsOnFirstRead`. *Applies to:* every layer between an application and a driver that opens something for a query, such as a connection, on every database.
[^POS-68106]: **POS-68106.** What `rowsOnFirstRead` opened is closed once, when the reading has ended, and the layer learns how it ended. *Applies to:* every result made with `rowsOnFirstRead`, on every database, except that it isn't told when closing the query fails after a function given to `mapRows` threw, if the rows come from a `RowSource` outside the framework.
[^POS-39610]: **POS-39610.** `rowsOnFirstRead` is public and stands in the framework, as an exception from the rule that the framework gets no new concept and no code only to share it. *Applies to:* `rowsOnFirstRead` in `components/runtime` of the framework package.

A layer that does more than open something can implement `RowSource` itself. That is the interface of an object that hands over rows one by one or all at once. `StatementRows`, which runs a statement, does so, and so does the result of an ORM call such as `all()`. [Reading the rows](../subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md#reading-the-rows) has the exact rules.

## Why

**Why one function.** The simplest way to do something before the first row is an async generator around the rows. But a generator hands over one row at a time, with several promises for each. Awaiting a result then reads it row by row, even when every row is already in memory. A `RowSource` avoids that, but has to get right what a generator does by itself: overlapping reads, a caller who stops early, and errors in each step.

**Why in the framework.** [The rule on the framework](../../../.agents/rules/never-change-the-framework-domain.mdc) allows no new concept there, and no code only to share it. `rowsOnFirstRead` is both, so this is an exception from the rule. Sharing the code is not the reason, because the rule doesn't accept that. The reason is what loops cost:

- **The aim** is that a loop gets a row that is already in memory through all layers in one call, without a promise for each layer. For this, the framework's row sources are to ask each other for the next row through a method whose name is a symbol that the framework doesn't export. A layer outside the framework can't have this method, so it costs a loop a promise for each row.
- **What it is worth:** we tried it with a version of the framework that has this method, and ran a loop over 500 rows of an ORM call in one process, without a database. With a `rowsOnFirstRead` outside the framework, which can't have the method, the loop took about 44% more CPU than with the one inside.
- **Why the symbol isn't exported instead:** the method is only safe when one reader uses it and waits for each row before it asks for the next. Code that breaks this loses rows without an error. And a layer outside would need more internals beside it, such as the queue for overlapping reads. One function with `open` and `close` is easier to keep and harder to misuse.

**The exception depends on that method, which the framework doesn't have yet.** Until then, `rowsOnFirstRead` saves nothing in a loop that a `RowSource` in each layer wouldn't save. So the first release with the function has to contain the method, too. If the method is not added, the function is removed before that release, and each layer gets a version of its own.

## Consequences

- From the first release with it, the function has to stay for all of Prisma ORM 8.
- A generator around the rows still works, for example in an extension that exists already, but awaiting its result reads row by row.

## Alternatives considered

- **A `RowSource` in each layer that opens something.** It can hand over all rows at once, as well as `rowsOnFirstRead` does. But the SQL runtime, the ORM, the Supabase client and the MongoDB client would each repeat the part that is hard to get right, and none could have the method for loops.
- **The function in the SQL runtime.** The MongoDB client can't import from there, and the method for loops would be out of reach there, too.
- **Open everything when the result is made.** A result that nobody reads would hold a connection.
