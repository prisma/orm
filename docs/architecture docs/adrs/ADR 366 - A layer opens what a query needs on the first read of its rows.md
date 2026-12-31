---
type: ADR
title: "A layer opens what a query needs on the first read of its rows"
description: "A result of Prisma ORM is made with a function that gets its rows, and the function runs on the first read: `new AsyncIterableResult(() => rows)`. An awaited result takes all rows at once. What a layer opens for the rows, such as a connection, it opens in that function. If it has to be closed, that happens once, and the layer learns how the reading ended. A generator, which gives row by row, is the special case and has a name of its own."
x-presents: [POS-39610, POS-68106, POS-80833]
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/packages-and-layering.md"
---

# ADR 366 — A layer opens what a query needs on the first read of its rows

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

## Decision

A query is sent when somebody reads its rows, and not when `query()` or `all()` is called. So **whoever makes a result passes a function that gets the rows, and the function runs on the first read:**

```ts
import { AsyncIterableResult } from '@prisma/orm-framework/components/runtime';

return new AsyncIterableResult(() => runtime.query(plan));
```

The caller gets an `AsyncIterableResult`, which it can loop over or await ([ADR 124](ADR%20124%20-%20Unified%20Async%20Iterable%20Execution%20Surface.md)). When it awaits, all rows are handed over at once.

**A layer that has to open something for the rows opens it in the function.** The Supabase client, for example, takes a connection for a query with a role, and has to give it back when the application has read the rows:

```ts
return new AsyncIterableResult(async () => {
  const session = await openRoleSession();
  return {
    rows: () => session.query(plan),
    close: (end) => {
      switch (end.outcome) {
        case 'succeeded':
        case 'stopped': // the caller left the loop: the session is still good
          return session.release();
        case 'failed':
          return session.destroy(end.error);
        default:
          return session.destroy(); // an outcome that a later release adds
      }
    },
  };
});
```

- **If nobody reads the result, the function never runs,** so a forgotten query takes no connection.[^POS-80833]
- **What has to be closed is closed once, when the reading has ended.** `close` always has to be there. If other queries use what was opened, too, as with the connection of the MongoDB client, it is `undefined`. If opening fails, there is nothing to close. When nothing failed before, the caller gets the error of `close`.[^POS-68106] [^POS-97172]
- **A layer that has to refuse rows while they are read returns `{ rows, assertCanRead }`.** `db.transaction()` does: once the transaction has closed, the rows of its queries can't be read any more. The check comes before anything is opened, so it can't come in a promise, or beside `close`.[^POS-14432]
- **Rows that are made one after the other are the special case,** and have a method of their own, `AsyncIterableResult.fromGenerator(generator)`. It is for a layer that has to wait for each row and still wants to hand it over at once, for example to decrypt it. Awaiting such a result reads it row by row. `new AsyncIterableResult(generator)`, the only form of release 8.0, goes on working and is deprecated.[^POS-59020]

[^POS-80833]: **POS-80833.** A result is made with a function that gets its rows on the first read, and a layer opens what the rows need in that function. *Applies to:* every result that Prisma ORM makes, on every database, except those of `queryStatement` and `mapRows`, and those whose rows are made one after the other by a generator.
[^POS-68106]: **POS-68106.** If what a layer opened for the rows has to be closed, it is closed once, when the reading has ended, and the layer learns how it ended. *Applies to:* every result made with `new AsyncIterableResult` and a function that gives `close`, on every database.
[^POS-97172]: **POS-97172.** The caller gets the first error, and the error of closing only when nothing failed before. *Applies to:* every result made with `new AsyncIterableResult` and a function that gives `close`, on every database.
[^POS-14432]: **POS-14432.** A layer that has to refuse rows while they are read gives `assertCanRead` with them, and not `close`. *Applies to:* every layer of Prisma ORM that passes on the rows of another result and opens nothing for them, on every database.
[^POS-59020]: **POS-59020.** Rows that a layer makes one after the other come from `AsyncIterableResult.fromGenerator`, and the constructor form that takes a generator goes on working and is deprecated. *Applies to:* every result whose rows a generator gives, on every database, also in extensions.

**A runtime that sends a statement** uses `queryStatement(body)`, which runs the statement as an activity with its middleware and gives the result.[^POS-46689]

[^POS-46689]: **POS-46689.** A runtime runs a statement that returns rows with `queryStatement`, which runs its middleware and gives the result. *Applies to:* the runtime of every database family, and runtimes that extensions write.

**How `close` learns the outcome.** It gets `succeeded` after the last row. It gets `stopped` when the caller stopped, or a function that the caller gave to `mapRows` threw.[^POS-72353] Otherwise it gets `failed` with the error, also when closing the query fails after such a stop.

[^POS-72353]: **POS-72353.** A reading that ends because the caller stopped, or because a function that the caller gave to `mapRows` threw, counts as stopped and not as failed. *Applies to:* the outcome that `close` gets when closing the rows does not fail, on every database.

**An outcome that `close` doesn't know counts as a failure.** A later release may add an outcome, so the type has a member for it ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)). `close` then does the same as after `failed`, but gets no error. In the example, it destroys the connection. That costs one connection that may have been good. To give it back could hand a broken one to the next query.[^POS-88296]

[^POS-88296]: **POS-88296.** A layer that closes what it opened for the rows, and gets an outcome that it does not know, does the same as after a failure. *Applies to:* every `close` that a layer of Prisma ORM gives to `new AsyncIterableResult`, on every database.

**A layer around a result whose iterator somebody replaced reads it only through that iterator,** row by row.[^POS-38780] A class that extends `AsyncIterableResult` may have its own iterator, for example to mask a value, and a layer around it must not get the value itself. This holds for layers only. When a caller awaits such a result itself, or calls `toArray()` or `first()`, the iterator isn't used, and the caller gets the rows unmasked, as in release 8.0. So a class that changes rows has to override `toArray()`, too. `mapRows` is better, because it changes the rows for every reader.

[^POS-38780]: **POS-38780.** A layer around a result whose iterator was replaced reads it only through that iterator, also when the result of the layer is awaited. *Applies to:* every layer around a class that extends `AsyncIterableResult`, or around an object of it, on every database.

## Why

**Why a function, and not a generator.** If a layer took the connection when `query()` is called, a query that nobody reads would hold it for ever. So the layer has to wait for the first read. The simplest way to do something before the first row is an async generator around the rows. But a generator hands over one row at a time, with several promises for each. Awaiting a result then reads it row by row, even when every row is already in memory.

**Why the constructor does it.** Opening on the first read, closing once and handing over all rows at once is what nearly every layer needs. So the obvious way to make a result has to give it. If a second function did, somebody who doesn't know it would take the constructor and get the slow way.

**Why the types are strict about `close`.** Each of these mistakes would lose something without an error, so each is a type error: a `close` that is missing, an `async` function that returns a result (the promise would read all rows first), and rows that are fetched beside a `close` before the function returns (if the query fails, nobody gets the `close`). The comment on the constructor lists them.

**Why in the framework.** [The rule on the framework](../../../.agents/rules/never-change-the-framework-domain.mdc) allows no new concept there, and no code only to share it. This is an exception, because of what loops cost. When a row needn't be waited for, one call brings it through all layers to the loop, without a promise for each layer. For this, the classes that read the rows ask each other for the next row in a way that is only safe when one reader uses it and waits for each row before it asks for the next. Code that breaks this loses rows without an error. So these classes stay internal, and a layer outside the framework gets the same speed through the constructor.[^POS-47498]

[^POS-47498]: **POS-47498.** How the results of the framework hand each other a row without a promise stays internal. *Applies to:* the classes in the framework package that read the rows of a result, for every database.

**The exception is for this one class.** For all other code, the rule holds as it stands, also for code that several families would like to share.[^POS-39610]

[^POS-39610]: **POS-39610.** The constructor of `AsyncIterableResult` opens and closes what a layer needs for its rows, in the framework, as an exception from the rule that the framework gets no new concept and no code only to share it. *Applies to:* `AsyncIterableResult` in `components/runtime` of the framework package.

## Consequences

- The forms of the constructor, `fromGenerator` and `queryStatement` are public. So once they are released, they stay for all of Prisma ORM 8, as [what stays compatible](../../oss/versioning.md#what-stays-compatible) requires.
- An extension may go on using a generator around the rows. Awaiting its result then reads row by row.

## Alternatives considered

- **A function of its own beside the constructor, `rowsOnFirstRead`.** The normal case would have the extra name, and the constructor would stay the slow way.
- **A public interface for objects that hand over rows one by one or all at once.** Each layer would repeat the part that is hard to get right: overlapping reads, a caller who stops early, and errors in each step. And in a loop, such an object would cost a promise for each row.
- **The code in the SQL runtime.** The MongoDB client can't import from there.
- **Open everything when the result is made.** A result that nobody reads would hold a connection.
