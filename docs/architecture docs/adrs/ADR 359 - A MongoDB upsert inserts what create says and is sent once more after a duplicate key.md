# ADR 359 — A MongoDB upsert inserts what `create` says and is sent once more after a duplicate key

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** MongoDB ORM
**Related:** [ADR 337 — A SQL driver does not resend a statement after its connection fails](ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md), [ADR 180 — Dot-path field accessor](ADR%20180%20-%20Dot-path%20field%20accessor.md) (update operations), [ADR 003 — One Query One Statement](ADR%20003%20-%20One%20Query%20One%20Statement.md), [ADR 164 — Repository Layer](ADR%20164%20-%20Repository%20Layer.md), [ADR 259 — Query fragments are functions](ADR%20259%20-%20Query%20fragments%20are%20functions.md) (writes stay inside the filter), [ADR 338 — Names Prisma puts in a database or a query begin with `prisma`](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md), [Project intent](../../design/00-purpose/project-intent.md) ("No hidden extra round-trips, fallbacks or guesses"), [MongoDB Family](../subsystems/10.%20MongoDB%20Family.md#upsert) (how it works today)

## At a glance

```ts
await db.orm.pages.where({ key: 'home' }).upsert({
  create: { key: 'home', visits: 0 },
  update: (u) => [u.visits.inc(1)],
});
```

The first call stores `visits: 0`. The second makes it `1`. Four simultaneous first calls store one document with `visits: 3`, if `key` has a unique index.

## Decision

**What is stored.** `upsert` returns the stored document, inserted or updated. Generated values are those the contract's `@onCreate` and `@onUpdate` give, such as a creation time.

| | Stored |
| --- | --- |
| No document matches | The `create` values, the generated create values, and the equality values of the `where`, which MongoDB copies into a document it inserts. Nothing from `update` |
| A document matches | The document with `update` and the generated update values applied. Nothing from `create` |

When the filter fixes `_id`, no generated id is sent, and the document gets the filter's.

On a match, each operation in `update` gives what `updateFirst` gives, and fails where `updateFirst` fails, such as `inc` or `push` on a stored `null`. Reading that `null` as 0 or as an empty list could not be taken back once applications rely on it, while a failure can be loosened later, for both methods together. An operation whose result the pipeline cannot reproduce is refused and never approximated; [MongoDB Family](../subsystems/10.%20MongoDB%20Family.md#upsert) lists these. One of them only the server can see: a `pull` of a value that a custom codec encodes to a document or a regular expression. `$pull` uses such a value as a condition, and the pipeline could only compare it as a whole, so the command fails when it compares an item of the list with such a value. In a member of a value object, `$pull` compares a document as a whole too, so only a regular expression is refused there. Nothing checks a value that a codec encodes to a document whose keys are MongoDB operators, such as `$each` or `$gt`: `updateFirst` sends it as an operator, and `upsert` stores or compares it as a plain document. A codec must not encode a value that way.

**One command.** `upsert` sends one `findAndModify` with an update pipeline: an update written as aggregation stages, which can compute each field. Simplified, the example sends:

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
// inserting: { $eq: [{ $type: '$_id' }, 'missing'] }
```

The listing leaves out what the real command also has: a `$literal` around each value, so that MongoDB never reads a value as an expression, and checks that refuse a stored `null` and an integer past the 64-bit range.

An empty `update` has a second form, `{ $setOnInsert: create }`. That operator writes only on an insert, so there is nothing to choose per field and no insert to recognise. No generated update values are added, as an empty update gets none elsewhere, and the filter is sent as it is.

**An insert is recognised by what MongoDB does, not by what the document holds.** The pipeline runs in both cases. While MongoDB inserts, the document has no `_id` yet, so a missing `_id` means an insert. When the filter names `_id`, MongoDB has already copied it, and that sign is gone. Then `upsert` adds a condition on a reserved field:

```js
query: { $and: [{ _id: id }, { prisma_upsert_inserting: null }] }
// inserting: { $ne: [{ $type: '$prisma_upsert_inserting' }, 'missing'] }
```

A condition of `null` also matches a document without the field, so every stored document still matches. When none does, MongoDB copies the `null` into the document it inserts, so the field is present only on an insert. The pipeline removes it, and it is never stored. The condition has a cost: it switches off MongoDB's own retry of a refused insert, which is one reason for the second attempt below. A contract in which a model stores a field or an embed relation under that name is refused when it is emitted, built in TypeScript or loaded. That covers what Prisma writes. If another tool stored a field of that name, an `upsert` by `_id` goes wrong: with `null`, or a list that contains `null`, in it, the values of `create` are written over the document and the field is removed, and with any other value the `upsert` does not find the document, and its insert fails with a duplicate `_id` if it has the same one. The name begins with `prisma_`, as [ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md) requires of every name Prisma puts in a query, and says what it is for, so that nobody stores it by accident. ADR 338 also wants a collision with a user's object never to cost data. For a field in a contract that holds, because the contract is refused. For a field that another tool stored it does not, and we accept that, because the tool would have to store one of these under exactly this name.

**One second attempt.**

| Error | What happens |
| --- | --- |
| The server refuses the command with a duplicate-key error (11000) | The ORM sends the same command, with the same generated values, once more. Middleware sees two statements, and can change the values of each |
| The server refuses the second attempt | The error reaches the caller. With 11000, another document usually holds the value of another unique field |
| Middleware throws an 11000 itself, for example from an insert into an audit collection | The error reaches the caller. Such middleware can run after the command, when the document is already stored, and a second attempt would then apply the update twice |
| Any other error | It reaches the caller |

To tell the first case from the third, our runtime records each error that the MongoDB driver raises for the ORM's command, and the ORM sends again only after an error recorded for the command it sent.

## Why

**`create` means create.** Our SQL client inserts `create`, and so does Prisma 6: [its own test](../../../test/integration/test/ports/prisma/functional/methods-upsert-native-atomic/methods-upsert-native-atomic.test.ts) asserts it. MongoDB's update operators cannot leave a field out of an insert. In the example, `$inc` starts from 0 on a missing field and stores 1, and `$setOnInsert` cannot add the 0 from `create`, because MongoDB refuses two operators on one field. The 0 would be lost with no error.

**Simultaneous first calls are the normal case for `upsert`.** MongoDB retries a refused insert itself, but [its manual](https://www.mongodb.com/docs/manual/reference/command/findAndModify/#upsert-with-unique-index) sets two conditions: the filter is nothing but equality on the fields of the unique index, and the update does not change those fields. The reserved field breaks the first one, and so does any other condition, such as the one on the discriminator that `variant(...)` adds to choose one variant of a polymorphic model. The second one made no difference in our measurement: a pipeline that writes the filter's field was retried as well. Measured on MongoDB 8.2.6, with four simultaneous upserts on each of 200 new keys:

| Filter | Calls that failed, of 800 |
| --- | --- |
| The uniquely indexed field alone, no second attempt of ours | 0 |
| `_id` with the reserved field, no second attempt | 586 |
| `_id` with the reserved field, one second attempt | 0, and every count was right |

**The second attempt is an exception to "no hidden extra round-trips", for one reason: the server has answered, and stored nothing.** The first command was refused as a whole, so sending it again cannot apply the update twice. That also holds when a document matched and `update` set another unique field to a value that is taken: the command is sent again, and the second refusal reaches the caller. ADR 337 covers the opposite case, a connection that fails after a statement was sent, where nobody knows whether it ran; there a driver does not send it again. The extra round trip happens only after a refusal, and middleware sees it.

**It keeps to one statement per plan.** [ADR 003](ADR%20003%20-%20One%20Query%20One%20Statement.md) says that a plan compiles to exactly one statement, and names multi-step upserts among what a plan may not hold. `upsert` runs one plan, and after a refusal runs the same plan again. Each run is one statement with its own cycle, which middleware sees on its own. The second run is the decision of the ORM, not of the plan. [ADR 164](ADR%20164%20-%20Repository%20Layer.md) lets the SQL ORM, as the layer above plans, send several statements for one call, and the MongoDB ORM holds the same place above its plans. ADR 164 puts writes of several statements in a transaction by default; here at most one of the two runs stores anything, so there is nothing to undo.

## Alternatives considered

- **Two commands, a find and then an insert or an update.** They are not atomic.
- **Update operators, with the result documented.** A parameter called `create` promises that its values are what is inserted, and code moved from Prisma 6 or from our SQL client stores other data with no error.
- **Recognising an insert by comparing the document's field names with the filter's.** It needs no reserved field, and so no second attempt for a filter that is nothing but equality on the unique key. But a stored document may hold only the filter's fields, and this takes it for a new one and writes `create` over it.
- **Leaving the retry to the caller.** Every `upsert` by `_id` whose `update` is not empty would need one. A caller sees code 11000 and cannot tell a lost race from a value that another document really holds.
- **Sending the command again after any error with code 11000.** That includes an error of middleware, and could apply the update twice.

## Consequences

- `create` can still contradict the `where`. `where({ key: 'home' })` with `create: { key: 'start' }` stores `start`, so the same call does not find that document the next time. For `_id`, MongoDB refuses the insert. This is a known gap and not a decision of this record: our SQL client refuses such a call ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)), and the MongoDB client is to refuse it too before it is generally available (TML-4475).
- Without a unique index on the filter's fields, two simultaneous upserts can both insert. That is how MongoDB works, and the method's documentation says so.
- After an error in one operation, a MongoDB transaction [has to be aborted and run again](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/). When the client gets transactions, `upsert` must not make the second attempt inside one.
- A value that both `create` and `update` give is sent twice, so a document of about half [MongoDB's size limit of 16 MiB](https://www.mongodb.com/docs/manual/reference/limits/#bson-documents) can make the command too large.
- An executor that is not our runtime records no driver errors, so an `upsert` through it gets no second attempt, and the caller sees the 11000. One that wraps our runtime keeps it by passing on the same plan object, not a copy.
