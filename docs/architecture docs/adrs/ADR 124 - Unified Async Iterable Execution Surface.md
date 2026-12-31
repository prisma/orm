---
type: ADR
title: "Unified Async Iterable Execution Surface"
description: "Every call that can return many rows returns one kind of result, an `AsyncIterableResult`: loop over it to read row by row, or await it for all rows. It can be looped over once. There is no separate method for streaming. Whether rows arrive in batches or all at once is decided by the options of the driver, and never by the runtime."
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
---

# ADR 124 — Unified Async Iterable Execution Surface

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

## At a glance

A query returns one kind of result, which you can read row by row or await whole:

```ts
for await (const user of db.orm.User.all()) {
  // one row at a time
}

const users = await db.orm.User.all(); // every row
```

## Decision

Every call that can return many rows returns an `AsyncIterableResult<Row>`, which is both an `AsyncIterable<Row>` and a `PromiseLike<Row[]>`:

- Loop over it with `for await` to read one row at a time, or await it (or call `toArray()`) to get every row.
- It can be looped over once. A second loop, or a loop after an await (or an await after a loop), fails with an error that says what to do instead. Awaiting it again returns the same array.
- A layer that changes each row, such as an ORM that turns documents into rows, makes a new result from the one it got. The two can't both be read, so a statement is never sent twice.
- There is no separate streaming API and no choice of mode at the call: the same call serves a small lookup and a large export.

The runtime of every family returns it, and so do ORM calls that can return many rows, such as `all()`. A call that returns at most one row, such as `first()`, returns a promise of that row, and a call that reports only how many rows it changed resolves that count.

How rows arrive is the driver's business, not the runtime's. A driver may read every row before yielding the first, or read through a server-side cursor in batches, so that a loop holds one batch in memory at a time. Which of the two a driver does is set by its own options; the runtime does not choose between buffering and streaming.

## Why

Most data layers return a complete array, `Promise<Row[]>`, and add a separate streaming API later. Everything built on the array, from result mapping to middleware, then assumes every row is in memory, and the streaming path becomes a second surface with its own gaps. One result type that is both iterable and awaitable keeps one surface for every lane, and lets a large read stream, when the driver is set to stream, without the caller choosing a different API.

## How the rows reach the caller

Awaiting and looping read the same rows through the same steps, in the same order. Each driver row goes to the middleware's `onRow` hook, is counted for the row count that middleware gets, and is decoded. What differs is who asks for the next row. In a loop the caller does, with one `next()` for each row. An awaited result can ask for all the rows in one call, and the object that runs the statement goes through them itself. That saves the promises that a `next()` between the caller and that object costs for each row.

Whoever makes a result passes a function that gets its rows, for example from another result ([ADR 366](ADR%20366%20-%20A%20layer%20opens%20what%20a%20query%20needs%20on%20the%20first%20read%20of%20its%20rows.md)). Rows that come from an iterator that isn't the framework's own are read row by row also when the result is awaited: those of a generator that somebody wrote, and those that a result gets from another one whose iterator was replaced or which another copy of the framework made.

When reading a row fails and closing the driver's rows fails too, the caller gets the first error, which says what went wrong.

[Reading the rows](../subsystems/4.%20Runtime%20&%20Middleware%20Framework.md#reading-the-rows) in the runtime doc describes the steps in detail.

## Consequences

- Code that awaits a query works as with any promise; code that needs to stream loops over the same call.
- Middleware and the result decoder see rows one at a time, so they work for both uses.
- A result can be looped over only once, which surprises code that loops twice; the error says what to do.

## Alternatives considered

- **`Promise<Row[]>`, plus a separate `stream()` method.** Two surfaces that drift apart, and a choice the caller has to make at every call.
- **Hand rows from layer to layer in arrays of several rows.** This would save promises too, but every layer would have to handle arrays, and middleware would see rows it doesn't see now: with arrays of ten, `onRow` could have run for all ten when the third can't be decoded.
- **Let the runtime pick buffering or streaming from a size estimate (EXPLAIN or a probe fetch).** It adds a round trip and a mode that changes with the data. The driver's cursor, when it is turned on, already bounds memory, so this was not built.
