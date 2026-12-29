# ADR 359 — A MongoDB upsert is one command that fills a new document from `create`

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** MongoDB ORM
**Related:** [Project intent](../../design/00-purpose/project-intent.md), [ADR 003 — One Query One Statement](ADR%20003%20-%20One%20Query%20One%20Statement.md), [ADR 180 — Dot-path field accessor](ADR%20180%20-%20Dot-path%20field%20accessor.md) (update operations), [ADR 338 — Names Prisma puts in a database or a query begin with `prisma`](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md), [MongoDB Family](../subsystems/10.%20MongoDB%20Family.md#upsert) (how it works today)

## At a glance

```ts
await db.orm.pages.where({ key: 'home' }).upsert({
  create: { key: 'home', visits: 0 },
  update: (u) => [u.visits.inc(1)],
});
```

The first call stores `visits: 0`. The second makes it `1`. If `key` has a unique index, four simultaneous first calls store one document with `visits: 3`: MongoDB turns three of them into updates itself.

## Decision

**What is stored.** `upsert` returns the stored document, inserted or updated. Generated values are those the contract's `@onCreate` and `@onUpdate` give, such as a creation time.

| | Stored |
| --- | --- |
| No document matches | The `create` values, the generated create values, and the equality values of the `where`, which MongoDB copies into a document it inserts. Nothing from `update` |
| A document matches | The document with `update` and the generated update values applied, as `updateFirst` applies them. Nothing from `create` |

**One command.** The ORM sends one `findAndModify` and never a second one. When the server refuses it, the error reaches the caller, also a duplicate-key error (code 11000). The command holds an update pipeline: an update written as aggregation stages, which can compute each field. Simplified, the example sends:

```js
{
  findAndModify: 'pages',
  query: { key: 'home' },
  update: [{ $addFields: {
    key: { $cond: [inserting, 'home', '$key'] },
    visits: { $cond: [inserting, 0, { $add: [{ $ifNull: ['$visits', 0] }, 1] }] },
  } }],
  upsert: true,
  new: true,
}
```

The listing leaves out what the real command also has: a `$literal` around each value, so that MongoDB never reads a value as an expression, and checks that make the command fail where `updateFirst` fails. An operation that the pipeline cannot apply as `updateFirst` does is refused. [MongoDB Family](../subsystems/10.%20MongoDB%20Family.md#upsert) lists these, and the one difference that is not refused: a value that a custom codec encodes to MongoDB operators is data in an `upsert`. An empty `update` is sent as `{ $setOnInsert: create }` with the filter as the caller gave it, because there is nothing to choose per field. What follows is about every other `update`.

**How the pipeline recognises an insert.** MongoDB runs the pipeline in both cases. While it inserts, the document holds only what MongoDB copies from the filter. The sign of an insert depends on the `where`:

| The `where` | `inserting` |
| --- | --- |
| Does not name `_id` | The document has no `_id` |
| Is one equality on `_id`, and the model has another required field | The document holds nothing but its `_id` |
| Names `_id` in any other way, or is one equality on it and every other field of the model is optional | The document has the reserved field `prisma_upsert_inserting` |

The first two send the filter as the caller gave it. Only the third adds conditions:

```js
query: { $and: [
  { _id: id, tenant: 7 },
  { prisma_upsert_inserting: null },
  { prisma_upsert_inserting: { $exists: false } },
] }
```

Both conditions are needed. MongoDB copies the `null` of the first into a document that it inserts, so the field is present on every insert. The second keeps out each stored document that has the field, so the field is never present on a match. The pipeline removes it, and it is never stored.

## Why

**`create` means create.** Our SQL client inserts `create`, and so does Prisma 6: [its own test](../../../test/integration/test/ports/prisma/functional/methods-upsert-native-atomic/methods-upsert-native-atomic.test.ts) asserts it. MongoDB's update operators cannot leave a field out of an insert. In the example, `$inc` starts from 0 on a missing field and stores 1, and `$setOnInsert` cannot add the 0 from `create`, because MongoDB refuses two operators on one field. The 0 would be lost with no error.

**The database settles a race, or the application does.** When several calls insert the same new key at once, MongoDB inserts one document and refuses the other inserts. It then retries a refused command itself, as an update, if [three conditions](https://www.mongodb.com/docs/manual/reference/command/findAndModify/#upsert-with-unique-index) hold: the filter is nothing but equality, its fields are exactly those of the unique index that clashed, and the update does not change them. That is why the filter stays as it is where it can. For every other clash MongoDB [leaves the choice to the application](https://jira.mongodb.org/browse/SERVER-14322), and so do we. The error reaches the caller in the way the MongoDB client passes on every error of the driver; this record does not decide its form. The caller decides whether to call `upsert` again.

**The reserved field cannot cost data.** [ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md) gives the name its prefix, and asks that a collision with a user's object costs one rename and never data. A contract in which a model stores a field or an embed relation under the name is refused. A document in which another tool stored the field does not match a filter that has the two conditions, so nothing can be written over it.

## Alternatives considered

- **Sending the command again after a duplicate-key error.** It is a round trip that the caller does not see, which the project intent rules out. It takes a choice from the application: only the application knows whether a document that another call has just inserted may be updated. Inside a transaction it is no use, because the error ends the transaction. And once applications rely on it, it cannot be removed.
- **The reserved field for every filter that names `_id`.** The extra conditions switch off MongoDB's own retry, so simultaneous first calls by `_id` alone would fail.
- **Two commands, a find and then an insert or an update.** They are not atomic.
- **Update operators, with the result documented.** A parameter called `create` promises that its values are what is inserted.

## Consequences

- Simultaneous first calls can fail with code 11000 in each of these cases:
  - The `where` is more than equality on `_id` or on the fields of one unique index. `variant()` adds a condition on the discriminator.
  - The `where` is `_id` alone, every other field of the model is optional, and `update` is not empty, so the reserved field is needed.
  - `update` changes a field of the `where`.
  - The inserts clash on a value that is not in the `where`: the calls give the same value for another unique index in `create`, `_id` included, or `create` contradicts the `where`.
- `upsert` updates whatever document it finds, also one that another call has just inserted. An application that has to look first calls `create`, and reads the document when that fails with code 11000.
- Without a unique index on the filter's fields, two simultaneous upserts can both insert.
- For a `where` that is one equality on `_id`, a model with another required field and an `update` that is not empty, a stored document that holds nothing but its `_id` counts as new and gets `create`, not `update`. This is the price of leaving the filter as it is, so that MongoDB settles the race. It takes a document that the model does not allow, such as one that another tool wrote, and nothing stored is lost.
- When another tool stored `prisma_upsert_inserting` in a document, an `upsert` whose filter has the two conditions does not find that document. It fails with code 11000 on `_id`, or can insert a new document if the filter does not fix one `_id`.
- `create` can contradict the `where`. `where({ key: 'home' })` with `create: { key: 'start' }` stores `start`, so the same call does not find that document the next time. Our SQL client refuses such a call ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)). This is a known gap and not a decision of this record.
- A value that both `create` and `update` give is sent twice, so a document of about half [MongoDB's size limit of 16 MiB](https://www.mongodb.com/docs/manual/reference/limits/#bson-documents) can make the command too large.
