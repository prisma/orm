---
type: ADR
title: "A MongoDB read returns a value of the field's type, or fails"
description: "MongoDB doesn't enforce the contract, so a read checks each value, list, embedded document and enum. A value that the field's type doesn't hold fails with `RUNTIME.DECODE_FAILED`, which names the field, and the document if the read fetched its `_id`. A number is read from another number type if the value is the same, and a list that Prisma 6 left out reads as `[]`. The record names the gaps that remain, such as the fields of a variant read through its base."
x-presents: [POS-89501, POS-30749]
x-belongs-to: "/design/subjects/types-and-values.md"
x-concerns:
  - "/design/subjects/databases/mongodb.md"
---

# ADR 356 — A MongoDB read returns a value of the field's type, or fails

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-31
**Domain:** MongoDB runtime, ORM and query builder
**Related:** [ADR 209 — Mongo result-shape as a structural plan field](ADR%20209%20-%20Mongo%20result-shape%20as%20a%20structural%20plan%20field.md), [ADR 157 — Execution enums](ADR%20157%20-%20Execution%20enums.md), [ADR 258 — List cardinality has independent container and element nullability](<./ADR 258 - List cardinality has independent container and element nullability.md>) (this ADR changes what it says about a `null` in a list that is read)

## At a glance

```prisma
model User {
  id   ObjectId @id @map("_id")
  name String
  tags String[]
  @@map("users")
}
```

The collection holds a document whose `name` is a number and which has no `tags`:

```js
{ _id: ObjectId('65f0000000000000000000a1'), name: 5 }
```

A read of it fails, because a row has the type `{ id: string; name: string; tags: string[] }`:

```ts
await db.orm.users.select('id', 'name').all();
// RUNTIME.DECODE_FAILED: Failed to decode field name of the document with _id 65f0000000000000000000a1
// in collection 'users' with codec 'mongo/string@1': mongo/string@1 wire value must be a string;
// received a number. If other models share this collection, this may be a document of one of them, which is not damaged.
```

## Decision

**A MongoDB read returns a value of the field's type, or it fails with `RUNTIME.DECODE_FAILED` and names the collection, the field, and the document if the read fetched its `_id`.**[^POS-89501]

[^POS-89501]: **POS-89501.** A MongoDB read must return a value of the field's type, or fail with `RUNTIME.DECODE_FAILED`. *Applies to:* Every read whose fields Prisma knows: of the ORM client, prepared, of the documents that a write returns, and of the pipeline builder as long as it knows the shape. Not `db.raw`, and not the gaps that ADR 356 names, such as the fields of a variant read through its base.

Without this, the application gets `undefined` for a required list, or the number 5 for a `String`. It then fails later, far from the cause, or stores the wrong value again. The types of values come from the contract, "so what an editor shows is what a query returns" ([Types and values](../../design/subjects/types-and-values.md)). MongoDB doesn't make that true itself: a contract read from a Prisma 6 schema has no validators, and neither has a collection that Prisma doesn't manage. So the read checks it. SQL codecs follow the same rule, most visibly on SQLite, which also stores any value in any column.

It holds for every read that knows its fields: the ORM's reads and includes, prepared reads, the documents that a write returns, and the pipeline builder as long as it knows the shape of the documents. `db.raw` returns what is stored.

### What a read accepts

| Stored | The read |
| --- | --- |
| No value, or `null`, for an optional field | gives `null` |
| No value, or `null`, for a required field | fails; a required list can be filled, [see below](#a-list-that-prisma-6-left-out) |
| `null` in a list whose elements are required | fails, unless the element's type holds `null`, as `Json` and `Bson` do. ADR 258 left this to the database, which on MongoDB checks it only where there is a validator |
| One value where a list belongs, or a list or a single value where an embedded document belongs | fails |
| An `int`, a `long` or a `double` for a field of another of these types | gives the number, if the field's type holds it exactly |
| A `decimal` for another number type, or another number type for a `Decimal` | fails |
| Any other value that the field's codec doesn't hold | fails |
| A value that isn't a member of the field's enum | fails |

- **The codec decides about a value,** in its `fromWire`. The codecs of Prisma refuse what their type doesn't hold. An extension's codec that doesn't refuse returns the wrong value.
- **Numbers.** MongoDB compares numbers by value, so a filter for the value that was read finds the document. An `Int` refuses a fraction and a number outside its range, because nothing is rounded. MongoDB compares a `decimal` by value, too, but accepting it can be added later, and refusing it later can't.
- **`null` in a required `Json` or `Bson` field** fails although the type holds `null`, because a write refuses it there. In a list, a write accepts it.
- **Enums.** On SQL the database checks the members, so queries don't. On MongoDB nothing does where there is no validator. The discriminator of a model with variants isn't checked: its value says which kind of document this is.
- **A dotted key in `addFields`** such as `'homes.label'`. The list `homes` is decoded and checked, as without the stage. Where it is missing, MongoDB creates one document in its place, and the read fails, because the row type says that `homes` is a list.
- **A codec that the client lacks.** A query whose result has such a field fails with `RUNTIME.CODEC_DESCRIPTOR_MISSING` before the command is sent. If the check came when the document is read, an update would be stored and the call would fail, and a retry would count twice.

### A list that Prisma 6 left out

Prisma 6 leaves an unset list out of the document. So with a contract read from a Prisma 6 schema, a missing or `null` required list reads as `[]`, also inside a composite value. There, Prisma 6.19.3 returns `null` for a missing list, against its own type.[^POS-30749]

[^POS-30749]: **POS-30749.** A missing or `null` required list must read as `[]`, and not fail. *Applies to:* MongoDB, only for a managed collection of a contract read from a Prisma 6 schema, also inside a composite value.

The query builder's `missingListMeansEmpty` decides where this holds. The collection is `managed`, the contract holds no validator for it, and it isn't a time series, which Prisma 6 doesn't have. Only the reader of Prisma 6 schemas writes such a contract. For an included document, its own collection decides. **Another contract source that leaves out validators must also decide what a missing list means,** or it turns this on by accident.

Elsewhere such a list fails the read. A managed collection of a Prisma 8 contract has a validator that requires the key, so a document without it is a defect that should be seen. On another collection nothing says that a missing list means an empty one, and `String[]?` can say that it may be missing.

The list is filled in the row only. Nothing is written, and `where({ tags: [] })` doesn't find the document.

## The failure

- **It names the document that holds the wrong value.** For a document that `include` loaded, `collection`, `documentId` and `path` are its own, so the three lead straight to the document to repair, and the path is `name` and not `author.name`. If that document has no `_id`, there is no `documentId`. For a pipeline, `path` and `documentId` belong to the document that the pipeline returned.
- **The error doesn't contain the stored value:** not in its message, nor in `details` or in the `cause` of a codec of Prisma. It can be personal data, and errors end up in logs. `details.wirePreview` describes the value that a codec refused by its type and size, as in `string of 9 characters`. The message names the BSON type as far as it is known: the driver hands over an `int`, a `long` and a `double` as the same JavaScript number, so the message says "a number". The members of an enum come from the contract, so it lists them. **`documentId` is the exception,** also when the `_id` itself is the wrong value, because without it nobody finds the document. For a `Json` field, the message and `details.valuePath` name the place of the wrong value by the keys of the stored document, and these are part of it, too. An extension's codec writes its own message.[^POS-53984]
- **What to do stands in `nextActions`:** repair the value, change the field's type, or leave the field out. A codec that knows better brings its own, which replace these. MongoDB can't change an `_id`, so for a wrong one the advice is to write a new document in place of the stored one, and only the links of the codec are added. `select` can't leave out a field of an included document, so there the advice is to repair that document, or to leave out the include. After a delete there is nothing to repair. After a write, the way to leave the field out is the ORM client's `select`, because the pipeline builder's `findOneAndUpdate` and `findOneAndDelete` can't leave out a field.
- **It says that a document of another model isn't damaged.** Models can share a collection without a discriminator, and each is then read from every document in it. Somebody could otherwise "repair" a correct document. After an insert or a delete it doesn't say so: the inserted document is of this model, and the deleted one is gone.
- **After a write, `details.write` is `'applied'`.** `updateFirst` with an `inc` can fail on a field that it didn't touch, and a retry would count twice. The runtime adds it only if it sent the command to the driver, and not if a middleware answered. `updateAll` reads its documents with a second command, and adds it there under the same condition. Other values can follow, for example for transactions.[^POS-22025]

[^POS-53984]: **POS-53984.** An error about a stored value that a MongoDB read cannot decode must not contain the value, in its message, its details or the cause of a codec of Prisma. *Applies to:* MongoDB, every codec of Prisma, for `RUNTIME.DECODE_FAILED` of a read. Not `documentId`, which names the document also when its `_id` is the wrong value. Not the keys of the stored document that name a place inside a `Json` field. Not an error about a value that the application passes in.
[^POS-22025]: **POS-22025.** If a document that a stored write returns can't be decoded, the error must have `details.write: 'applied'`. *Applies to:* MongoDB, for `RUNTIME.DECODE_FAILED` after a command that was sent to the driver. Not if a middleware answered in its place.

## Gaps that remain

For these, a read can still return a value that contradicts its type:

- **The fields of a variant, read through its base.** The shape has the base's fields only.
- **An include whose target is a variant.** Its own fields are checked. The base's fields, which the row's type doesn't have either, come back as they are stored.
- **A discriminator** with a value that no variant declares, which its type doesn't have.
- **An included required relation whose document is gone.** It reads as `null`, although its type is the related model.
- **The parameters of a type.** A `Vector(4)` that holds three numbers is returned, because the client has one codec for each type, without its parameters ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version,%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).
- **A composite type inside itself,** below the first level.
- **Embedded models.**
- **A pipeline after a stage where the builder loses the shape,** such as `group` or `lookup`, and a field that it computes.
- **A required value in an optional embedded document, after a dotted key in `addFields`** such as `'address.label'`. If it is missing, it reads as `null`, because the stage can have created the document.

## Consequences

- One document that doesn't fit fails a whole page that worked before. The application finds these documents before it deploys, by reading each of them through its client.
- A new enum member is deployed everywhere before its value is written.
- A required field that is added to a collection with documents is written into them before the new contract is deployed.

## Alternatives considered

- **Return the value, and widen every type** to include `null`, `undefined` and any other value. That is the driver, which `db.raw` offers.
- **Return the value, and report it to a log.** The type stays untrue, and the failure still comes far from its cause.
- **Convert where that is possible,** such as `"5"` to 5. It hides which documents are wrong, and a filter disagrees with what the read shows.
- **A setting that chooses.** Every type would depend on it.
- **Fill missing lists in every collection.** It would hide the defects above. Failing now and filling later breaks nobody, and the reverse would.
- **Fetch `_id` also when `select` leaves it out,** so that the error can always name the document. It changes what a query asks for. A read of whole documents names it.
