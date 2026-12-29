# ADR 359 — The MongoDB ORM does not retry an upsert after a duplicate key

**Status:** Accepted
**Date:** 2026-12-29
**Domain:** MongoDB ORM
**Related:** [Project intent](../../design/00-purpose/project-intent.md) ("No hidden extra round-trips, fallbacks or guesses"), [ADR 003 — One Query One Statement](ADR%20003%20-%20One%20Query%20One%20Statement.md), [ADR 337 — A SQL driver does not resend a statement after its connection fails](ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)

## At a glance

Two calls insert the same new page at the same moment:

```ts
await db.orm.pages.where({ key: 'home', site: 1 }).upsert({
  create: { key: 'home', site: 1, visits: 0 },
  update: (u) => [u.visits.inc(1)],
});
```

If `key` alone has a unique index, MongoDB inserts one page and can refuse the other call with a duplicate-key error (code 11000). The caller of that `upsert` gets the error.

## Decision

**The MongoDB ORM does not send an `upsert` again after a duplicate-key error.** It sends one command, and the error reaches the caller. This record does not decide the error's class.

What to use instead:

- **A `where` that is nothing but the unique key.** With `where({ key: 'home' })`, MongoDB [turns the refused insert into an update itself](https://www.mongodb.com/docs/manual/reference/command/findAndModify/#upsert-with-unique-index), if that key is the one that clashed and `update` does not change it. The guide names one exception: a `where` on `_id` alone with an `update` that is not empty, on a model whose other fields are all optional.
- **In every other case, the application decides.** It can call `upsert` again. If it has to look at the document before it changes it, it calls `create`, and reads the document when that fails. The [MongoDB queries guide](../../../skills/prisma-8/references/queries-mongo.md#workflow--orm-writes) shows how.

The `upsert` of this ORM is not MongoDB's own. A new document holds what `create` says, as in our SQL client, while MongoDB applies its update operators to a new document, too.

## Why

A retry by the ORM would take a choice from the application without a word. One application wants the update, another has to look first at what it did not expect, and a third runs everything in a transaction, where a retry cannot work, because the error ends the transaction. A second attempt can also fail like the first, when the stored document does not meet the `where`.

MongoDB already retries where that is safe for everybody, and [leaves the rest to the application](https://jira.mongodb.org/browse/SERVER-14322). The ORM adds nothing to that on its own: it would be a round trip that the caller does not see.

## Consequences

- A caller can meet code 11000 under load. The guide says for which calls.
- A retry could be added later, but not removed again once applications rely on it. No revisit-if condition is recorded.
