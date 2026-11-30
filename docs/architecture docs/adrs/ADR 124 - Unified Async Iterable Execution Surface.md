# ADR 124 — Unified Async Iterable Execution Surface

## At a glance

A query returns one kind of result, which you can read row by row or await whole:

```ts
for await (const user of db.orm.public.User.all()) {
  // one row at a time
}

const users = await db.orm.public.User.all(); // every row
```

## Decision

Every call that returns rows returns an `AsyncIterableResult<Row>`, which is both an `AsyncIterable<Row>` and a `PromiseLike<Row[]>`:

- Loop over it with `for await` to read one row at a time, or await it (or call `toArray()`) to get every row.
- It can be read once. Reading it a second time, by either route, throws and says to keep the array from `toArray()` instead.
- There is no separate streaming API and no choice of mode at the call: the same call serves a small lookup and a large export.

The SQL runtime returns it from every query, and the ORM client's reads, such as `all()`, return it too. Statements that change rows and return no rows use `execute()`, which resolves the statement's statistics instead.

How rows arrive is the driver's business, not the runtime's. The PostgreSQL driver reads through a server-side cursor in batches (100 rows unless `cursor.batchSize` says otherwise), so a loop holds one batch in memory at a time; with `cursor: { disabled: true }`, or in the `postgres()` client when no `cursor` option is given, it reads every row first. The runtime does not estimate result sizes or choose between buffering and streaming.

## Why

Most data layers return a complete array, `Promise<Row[]>`, and add a separate streaming API later. Everything built on the array, from result mapping to middleware, then assumes every row is in memory, and the streaming path becomes a second surface with its own gaps. One result type that is both iterable and awaitable keeps one surface for every lane, and lets a large read stream without the caller choosing a different API.

## Consequences

- Code that awaits a query works as with any promise; code that needs to stream loops over the same call.
- Middleware and the result decoder see rows one at a time, so they work for both uses.
- A result is single-use, which surprises code that reads it twice; the error says what to do.
- Whether a loop actually streams depends on the driver and its options, as above.

## Alternatives considered

- **`Promise<Row[]>`, plus a separate `stream()` method.** Two surfaces that drift apart, and a choice the caller has to make at every call.
- **Let the runtime pick buffering or streaming from a size estimate (EXPLAIN or a probe fetch).** It adds a round trip and a mode that changes with the data. The driver's cursor already bounds memory, so this was not built.
