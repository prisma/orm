# ADR 356 — A MongoDB read returns a value its field's type holds, or fails and names the document

**Status:** Accepted
**Date:** 2026-12-24
**Builds on:** [ADR 209 — Mongo result-shape as a structural plan field](ADR%20209%20-%20Mongo%20result-shape%20as%20a%20structural%20plan%20field.md), [ADR 315 — Each target declares the convenience date and time types over its own explicit types](ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md), [ADR 322 — Each target declares the scalar convenience types over its own explicit types](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)

---

## At a glance

```prisma
model User {
  id   ObjectId @id @map("_id")
  name String
  tags String[]

  @@map("users")
}
```

MongoDB stores whatever it is given, so a document can lack `tags`, or hold a number in `name`:

```js
{ _id: ObjectId('65f0000000000000000000a1'), name: 5 }
```

The type of a row says `name: string` and `tags: string[]`. So the read fails:

```ts
await db.orm.users.all();
// RUNTIME.DECODE_FAILED: Failed to decode field name of the document with _id
// 65f0000000000000000000a1 in collection 'users' with codec 'mongo/string@1': mongo/string@1 wire value must be a string;
// received 5. Repair the stored value, change the type of the field to one that holds it, or
// leave the field out of the read. db.raw reads the document as it is stored.
```

Before this decision the read returned `{ name: 5, tags: undefined }` under a type that says otherwise, and the application failed later, far from the cause, or stored the wrong value again.

## Decision

**A read returns a value the field's type holds, or it fails and names the document and the field.** A type holds the values a write of it stores.

The contract says what the application may rely on. MongoDB does not check it, so the read does. This is the rule SQL codecs already follow, most visibly on SQLite, which also stores any value in any column: a codec's `fromWire` refuses a value its column's type does not hold.

It holds for every read that knows its fields: ORM reads, includes, prepared reads, the documents a write returns, and the stages of the pipeline builder that keep a field's shape. `db.raw`, and a pipeline after a stage that loses the fields, return what is stored.

What the read checks:

- **The value.** Each codec checks the BSON type it is given, in every form the driver can hand it over (`promoteValues`, `promoteLongs` and `useBigInt64` change the form, not the answer).
- **The structure.** A list field holds a list, an embedded document is a document, a required value is there, and a list whose elements are required holds no `null`.
- **An enum.** A field typed by an enum holds one of its members. The discriminator of a polymorphic model is not checked against its enum.
- **The codec.** A field whose codec the client does not have fails with `RUNTIME.CODEC_DESCRIPTOR_MISSING` before the command is sent, so that a write is never applied and then unreadable.

Two exceptions change no meaning.

### The same value in another form is accepted

A `Float` reads a stored `int`, and a `long` in the safe integer range. An `Int` reads the `double` 5.0. MongoDB compares numbers by value, so a filter on the value the read returns finds the document. Text is never read as a number, nor an `ObjectId` as a `String`, because there a filter would not find it. For the same reason a `Time` refuses a stored `09:30`: a write stores `09:30:00.000`, and a filter looks for that text. A write, a filter and a value in the contract go on taking `09:30`.

### A list that Prisma 6 left out reads as empty

Prisma 6 leaves an unset list out of the document and reads it as `[]`. With a contract read from a Prisma 6 schema, a missing or `null` required list therefore reads as `[]`, also inside an embedded document. There we differ from Prisma 6.19.3, which returns `null` for a missing list although its own type says a list. The type promises a list, Prisma 6 made the gap on purpose, and the exception ends when the project moves to a Prisma 8 schema. The user writes the lists before that move, or declares them optional: the new validator refuses a document that lacks one, so the move stops on it, and a read of it fails.

`missingListMeansEmpty(contract, collection)` in `@internal/mongo-contract` decides where this holds: the collection is `managed`, the contract holds no validator for it, and it is not a time series. Of our own contract sources only the Prisma 6 reader writes such a contract. `contract-prisma6/test/missing-list-means-empty.test.ts` checks that no contract from Prisma 8 PSL or TypeScript meets the condition, under any policy and with any collection option. TypeScript contracts had no validators before 8.0.0-rc.18, but no reader accepts a contract that old.

The setting that leaves the validators out is `writesCollectionValidators: false` of `buildMongoContractFromDefinition`, which another contract source could pass, and its documentation says that it also fills missing lists. **A later setting that leaves out a validator must say what a missing list means too,** or it will turn this exception on by accident.

The contract does not state the fact itself. The condition needs no change of the stored format, and contracts read from a Prisma 6 schema already meet it. The cost is that the condition must go on holding for contracts that are already written.

On every other collection the read fails:

- A managed collection of a Prisma 8 contract has a validator that requires the key, so a document without it got past both the validator and the migration. That is a defect to see.
- On a `tolerated`, `external` or `observed` collection nothing says that a missing list means an empty one. The contract can say it: `tags String[]?` reads `null`.

Filling happens only in the row. Nothing is written back, and a filter does not see it: `where({ tags: [] })` does not find a document without `tags`, as in Prisma 6.

## The failure

The code is `RUNTIME.DECODE_FAILED`, as for every value that cannot be decoded, so an application catches one code. `details.reason` says what is wrong: `missing-value`, `null-value`, `not-a-list`, `not-a-document`, `value-refused` or `not-an-enum-member`. [The error reference](../../reference/error-reference.md#runtimedecode_failed) lists the payload.

- **It names the document that was read.** The ORM keeps `_id` in the projection when `select` leaves the id out, does not decode it, and removes it from the row again. Only a pipeline whose documents have no `_id` cannot name one. For a field of an included document, `collection` and `documentId` are those of the document that was read, and `path` starts with the relation, as in `author.name`.
- **One document fails the whole read,** and the error names the first one. `select` without the field reads the rest, and `db.raw` reads the document to repair it.
- **It says when a write was applied.** `create`, `createAll`, `updateFirst`, `updateAll`, `deleteFirst`, `upsert` and the pipeline builder's `findOneAndUpdate` and `findOneAndDelete` read documents after they wrote. An error of Prisma's raised while those documents are read, whatever its code, has `details.write: 'applied'`, so that code that retries can tell. That includes an abort at that moment and an error Prisma made that a middleware's `onRow` throws. The error is a new one with the original as its `cause`. In a transaction it is `'in-transaction'`: the write is stored if the transaction commits, and the failed read leaves the transaction open, so a callback that catches the error can still commit. A boolean could not say this. The set of values is open ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)). `deleteAll` reads first, so a document that does not fit stops it before anything is deleted, and its error names `deleteAndCount`. After `deleteFirst` and `findOneAndDelete` the document is gone, so their error does not advise repairing it.
- **An error without `write` proves nothing.** Errors of the MongoDB driver and of the application pass through as they are. An error of a hook that runs after the statement, such as `activityEnded`, and an error of a call that returns a count, do not have it. A lost connection, or an abort while the command runs, leaves open whether the write was stored.
- **It knows about shared collections.** Several root models may share a collection without a discriminator, and each is then read from every document in it. A document of another model is not damaged, so the message names the other models and the ways to tell them apart. A read that succeeds proves nothing there: a document of another model that has every required field reads as a row.

## Consequences

- One document that does not fit makes a page fail that worked before. The `prisma-8` skill has a script that finds such documents first, through the application's own client.
- A new enum member is deployed everywhere before its value is written, because an instance with the old contract fails on it.
- An include over a key stored in another type than the id it refers to still finds nothing, because the read never sees the documents it missed. The script finds a key that is not of the type its field declares, and a relation whose two fields the contract stores as different types.
- A required field added to a collection that has documents must be backfilled before the new contract is deployed. A read of an old document fails until then.
- `null` in a required `Json` or `Bson` field fails, although the type holds `null`, because a write of `null` to a required field is refused too. A `null` in a `Json[]` or `Bson[]` list is a value of the element's type, a write accepts it, and it is read.
- A `select` of indexed fields only is no longer answered from the index alone, unless the index holds `_id`.
- The plan's `resultShape` carries what the read needs: an enum's members, what a missing list becomes, and the other models of a shared collection ([ADR 209](ADR%20209%20-%20Mongo%20result-shape%20as%20a%20structural%20plan%20field.md#what-a-position-can-add)).

## Alternatives considered

- **Return the value, and widen every type.** Every field would be `T | null | undefined | unknown`. That is the driver, which `db.raw` offers.
- **Return the value, and report it to a log or a middleware.** The type stays untrue, and the failure comes later, far from its cause.
- **Convert where a conversion exists,** such as `"5"` to 5. It hides which documents are wrong, and a filter disagrees with what the read shows.
- **A setting that chooses.** Every type would depend on it.
- **Fill missing lists on every collection.** It would hide the defects above. Failing now and filling later breaks nobody; the reverse would.
- **Write "a missing key means empty" into the contract.** It would also serve a collection shared with Mongoose, but nobody has asked, and it adds a key to a stored format. It can be added later.
