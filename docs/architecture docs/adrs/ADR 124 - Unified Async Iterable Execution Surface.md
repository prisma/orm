# ADR 124 — Unified Async Iterable Execution Surface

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
- A layer that changes each row, such as the ORM renaming columns to fields, makes a new result from the one it got. The new result takes the rows: the first one then counts as read, so a statement is never sent twice.
- There is no separate streaming API and no choice of mode at the call: the same call serves a small lookup and a large export.

The runtime of every family returns it, and so do ORM calls that can return many rows, such as `all()`. A call that returns at most one row, such as `first()`, returns a promise of that row, and a call that reports only how many rows it changed resolves that count.

How rows arrive is the driver's business, not the runtime's. A driver may read every row before yielding the first, or read through a server-side cursor in batches, so that a loop holds one batch in memory at a time. Which of the two a driver does is set by its own options; the runtime does not choose between buffering and streaming.

## How the rows reach the caller

Awaiting and looping read the same rows through the same steps, in the same order: the driver, the `onRow` hook, the row count, decoding. They differ in who asks for the next row. In a loop the caller does, with one `next()` per row. When the result is awaited, the result asks the statement for all its rows in one call, and the statement goes through them itself, so that a row that is already in memory costs no promise for the caller's sake.

An `AsyncIterableResult` wraps an async generator. A generator that can hand over all its rows in one call is a `RowSource`: it has one more method, under the symbol `RowSource`. `StatementRows`, which runs a statement as an activity, is one. Any other generator is read row by row, also when the result is awaited. The method is keyed by a symbol because a generator may have a property of any name for its own purposes.

When reading a row fails and closing the driver's rows fails too, the caller gets the first error, which says what went wrong.

[The statement runner](../subsystems/4.%20Runtime%20&%20Middleware%20Framework.md#the-statement-runner) describes the steps in detail.

## Why

Most data layers return a complete array, `Promise<Row[]>`, and add a separate streaming API later. Everything built on the array, from result mapping to middleware, then assumes every row is in memory, and the streaming path becomes a second surface with its own gaps. One result type that is both iterable and awaitable keeps one surface for every lane, and lets a large read stream, when the driver is set to stream, without the caller choosing a different API.

## Consequences

- Code that awaits a query works as with any promise; code that needs to stream loops over the same call.
- Middleware and the result decoder see rows one at a time, so they work for both uses.
- A result can be looped over only once, which surprises code that loops twice; the error says what to do.

## Alternatives considered

- **`Promise<Row[]>`, plus a separate `stream()` method.** Two surfaces that drift apart, and a choice the caller has to make at every call.
- **Hand rows from layer to layer in arrays of several rows.** Every layer would have to handle arrays, and middleware would see rows beyond the one at which reading failed. One call for all rows gives the same gain without either.
- **Let the runtime pick buffering or streaming from a size estimate (EXPLAIN or a probe fetch).** It adds a round trip and a mode that changes with the data. The driver's cursor, when it is turned on, already bounds memory, so this was not built.
