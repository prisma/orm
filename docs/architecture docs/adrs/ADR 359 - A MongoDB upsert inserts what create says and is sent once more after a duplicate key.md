# ADR 359 — A MongoDB upsert inserts what `create` says and is sent once more after a duplicate key

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** MongoDB ORM
**Related:** [ADR 337 — A SQL driver does not resend a statement after its connection fails](ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md), [ADR 180 — Dot-path field accessor](ADR%20180%20-%20Dot-path%20field%20accessor.md) (update operations), [Project intent](../../design/00-purpose/project-intent.md) ("No hidden extra round-trips, fallbacks or guesses"), [MongoDB Family](../subsystems/10.%20MongoDB%20Family.md#upsert) (how it works today)

## At a glance

```ts
await db.orm.pages.where({ key: 'home' }).upsert({
  create: { key: 'home', visits: 0 },
  update: (u) => [u.visits.inc(1)],
});
```

The first call stores `visits: 0`. The second makes it `1`. Four simultaneous first calls store one document with `visits: 3`, if `key` has a unique index.

## Decision

**What is stored.** When no document matches the `where`, `upsert` inserts the `create` values, the generated create values, and the equality values of the `where`, which MongoDB copies into a document it inserts. Nothing comes from `update`. When a document matches, `upsert` applies `update` and the generated update values, and nothing from `create`.

**One command.** `upsert` sends one `findAndModify` with an update pipeline that chooses between `create` and `update` for each field. An `update` that changes nothing is sent as `$setOnInsert`.

**An insert is recognised by what MongoDB does, not by what the document holds.** While MongoDB inserts, the document has no `_id` yet, unless the filter supplied one. When the filter names `_id`, `upsert` adds the condition `_prisma_upsert_inserting: null`. MongoDB copies that field into the document only when it inserts. The pipeline reads it and removes it, so it is never stored. A contract that stores a field under that name is refused.

**One second attempt.** When the server refuses the command with a duplicate-key error (11000), the ORM sends the same command, with the same generated values, once more. A second refusal, and any other error, reaches the caller. A duplicate-key error that middleware throws also reaches the caller, because the document may be stored by then. The runtime records which errors the driver raised for which plan, and the ORM asks for its own plan only. Middleware sees two statements.

## Why

**`create` means create.** Our SQL client and Prisma 6 insert `create`. MongoDB's update operators cannot leave a field out of an insert: `$set` writes it either way. An `upsert` built from them stores 1 for the example above, with no error, and the parameter's name says otherwise.

**A stored document can look like a new one.** A document that holds only the filter's fields is legitimate. Taking it for an insert would write `create` over it.

**Simultaneous first calls are the normal case for `upsert`.** MongoDB retries a refused insert itself, but only when the filter is nothing but equality on the unique key. The reserved field, `variant(...)` and any further condition switch that off. Without a second attempt, most simultaneous calls by `_id` fail.

**The second attempt is an exception to "no hidden extra round-trips", for one reason: the server has answered, and stored nothing.** The first command was refused as a whole, so sending it again cannot apply the update twice. ADR 337 covers the opposite case, a connection that fails after a statement was sent, where nobody knows whether it ran; there a driver does not send it again. The extra round trip happens only after a refused insert, and middleware sees it.

## Alternatives considered

- **Two commands, a find and then an insert or an update.** They are not atomic.
- **Update operators, with the result documented.** The names of the parameters say otherwise, and code moved from Prisma 6 or from our SQL client stores other data with no error.
- **Comparing the document's field names with the filter's.** It needs no reserved field and no second attempt, but takes a stored document with only the filter's fields for a new one and overwrites it.
- **Leaving the retry to the caller.** Every `upsert` by `_id` would need one. A caller sees code 11000 and cannot tell a lost race from a value that another document really holds.
- **Sending the command again after any error with code 11000.** Middleware runs after the document is stored and can fail with that code itself, for example on an audit collection. The update would then be applied twice.

## Consequences

- Without a unique index on the filter's fields, two simultaneous upserts can both insert. That is how MongoDB works, and the method's documentation says so.
- An error ends a MongoDB transaction, so inside one a second attempt cannot succeed. Support for transactions has to let the first error through.
- A `create` value that differs from the `where` on the same field stores a document that the filter does not find. For `_id`, MongoDB refuses it.
- A value that both `create` and `update` give is sent twice, which counts towards MongoDB's limit on the size of a command.
- An executor other than our runtime does not record driver errors, so an `upsert` through it gets no second attempt.

No revisit-if condition is recorded.
