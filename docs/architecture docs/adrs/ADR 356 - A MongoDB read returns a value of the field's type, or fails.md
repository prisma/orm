---
type: ADR
title: "A MongoDB read returns a value of the field's type, or fails"
description: "MongoDB doesn't enforce the contract, so a read checks each value, list, embedded document and enum. A value that the field's type doesn't hold fails with `RUNTIME.DECODE_FAILED`, which names the field, and the document if the read fetched its `_id`. So does the include of a required relation whose document is gone. A number is read from another number type if the value is the same, and a list that Prisma 6 left out reads as `[]`. Some reads don't do this yet, such as one of a variant's fields through its base, and are meant to."
x-presents: [POS-89501, POS-74954, POS-30749]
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

**A MongoDB read returns a value of the field's type, or it fails with `RUNTIME.DECODE_FAILED` and names the collection, the field, and the document if the read fetched its `_id`.** This holds for the fields of the model that is queried, of a variant chosen with `variant(...)`, of an included document and of a document that a write returns, and in the pipeline builder as long as it knows the shape of the documents. An included required relation follows it, too: if its document is gone, the read fails. It doesn't hold yet for the reads under [Not reached yet](#not-reached-yet).[^POS-89501]

[^POS-89501]: **POS-89501.** A MongoDB read must return a value of the field's type, or fail with `RUNTIME.DECODE_FAILED`. *Applies to:* The fields of the model that is queried, of a variant chosen with `variant(...)`, of an included document and of a document that a write returns, and an included required relation. Also in a prepared read, and in the pipeline builder as long as it knows the shape of the documents. Not `db.raw`, not a field of a pipeline whose type is `unknown`, and not the reads that ADR 356 lists as not reached yet.

**All other reads whose row type gives a field a type are meant to follow the same rule.** `db.raw`, and a field of a pipeline whose type is `unknown`, return what is stored.[^POS-74954]

[^POS-74954]: **POS-74954.** A MongoDB read that is not checked yet is meant to return a value of the field's type, or fail with `RUNTIME.DECODE_FAILED`. *Applies to:* The reads that ADR 356 lists as not reached yet, such as one of a variant's fields through its base, and every other read whose row type gives a field a type. Not `db.raw`, and not a field of a pipeline whose type is `unknown`.

Without this, the application gets `undefined` for a required list, or the number 5 for a `String`. It then fails later, far from the cause, or stores the wrong value again. The types of values come from the contract, "so what an editor shows is what a query returns" ([Types and values](../../design/subjects/types-and-values.md)). MongoDB doesn't make that true itself: a contract read from a Prisma 6 schema has no validators, and neither has a collection that Prisma doesn't manage. So the read checks it. SQL codecs follow the same rule, most visibly on SQLite, which also stores any value in any column.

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
| No document for a required relation that is included | fails; an optional relation gives `null`, [see below](#a-required-relation-whose-document-is-gone) |

- **The codec decides about a value,** in its `fromWire`. The codecs of Prisma refuse what their type doesn't hold. An extension's codec that doesn't refuse returns the wrong value.
- **Numbers.** MongoDB compares numbers by value, so a filter for the value that was read finds the document. An `Int` refuses a fraction and a number outside its range, because nothing is rounded. MongoDB compares a `decimal` by value, too, but accepting it can be added later, and refusing it later can't.
- **`null` in a required `Json` or `Bson` field** fails although the type holds `null`, because a write refuses it there. In a list, a write accepts it.
- **Enums.** On SQL the database checks the members, so queries don't. On MongoDB nothing does where there is no validator. The discriminator of a model with variants [isn't checked yet](#not-reached-yet).
- **A dotted key in `addFields`** such as `'homes.label'`. The list `homes` is decoded and checked, as without the stage. Where it is missing, MongoDB creates one document in its place, and the read fails, because the row type says that `homes` is a list.
- **A codec that the client lacks.** A query whose result has such a field fails with `RUNTIME.CODEC_DESCRIPTOR_MISSING` before the command is sent. If the check came when the document is read, an update would be stored and the call would fail, and a retry would count twice.

### A list that Prisma 6 left out

Prisma 6 leaves an unset list out of the document. So with a contract read from a Prisma 6 schema, a missing or `null` required list reads as `[]`, also inside a composite value. There, Prisma 6.19.3 returns `null` for a missing list, against its own type.[^POS-30749]

[^POS-30749]: **POS-30749.** A missing or `null` required list must read as `[]`, and not fail. *Applies to:* MongoDB, only for a managed collection of a contract read from a Prisma 6 schema, also inside a composite value.

This holds where the collection is `managed`, the contract holds no validator for it, and it isn't a time series, which Prisma 6 doesn't have. Only the reader of Prisma 6 schemas writes such a contract. For an included document, its own collection decides.

Elsewhere such a list fails the read. A managed collection of a Prisma 8 contract has a validator that requires the key, so a document without it is a defect that should be seen. On another collection nothing says that a missing list means an empty one, and `String[]?` can say that it may be missing.

The list is filled in the row only. Nothing is written, and `where({ tags: [] })` doesn't find the document.

### A required relation whose document is gone

Somebody deletes a user, and the posts of that user stay. This is ordinary on MongoDB, which has no foreign keys. With `author User` in the schema, `include('author')` then fails on such a post:

```ts
await db.orm.posts.include('author').all();
// RUNTIME.DECODE_FAILED: Failed to include relation author of the document with _id 65f0000000000000000000a1
// in collection 'posts': the relation is required, and there is no User whose id equals the document's authorId. …
```

- **With `author User?` it reads as `null`,** and its type is `User | null`. MongoDB accepts this also where `authorId` is required, which SQL refuses ([ADR 250](ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md), decision 9). Otherwise an application whose users can be deleted would have no true way to say so.[^POS-42505]
- **The error says what the read knows,** which is that no document of the required model has this key. It doesn't say that one was deleted: the key can also have been wrong from the start, or belong to a document of another variant.
- **It doesn't show the key,** by the rule on [what an error carries](../../design/subjects/errors.md). `details` has the `relation`, the `keyFields`, the `relatedModel` and the `referencedFields`, which the key refers to, and `path` is the stored name of the key. The two are lists because a relation can have several key fields, although an include takes only one so far. The `documentId` leads to the key.
- **If the key itself is missing, `null` or of another type, and the read fetched it,** the error is about the key, because that is what has to be repaired.
- **The same read without the include works.**

[^POS-42505]: **POS-42505.** An optional to-one relation must be accepted over a required key. *Applies to:* MongoDB, in a Prisma schema, in TypeScript and in a Prisma 6 schema. Not SQL, where a foreign key, if the database has one, guarantees the related row. Not the reverse, a required relation over an optional key, which is refused on every database.

## The failure

- **It names the document that holds the wrong value.** For a document that `include` loaded, `collection`, `documentId` and `path` are its own, so the three lead straight to the document to repair, and the path is `name` and not `author.name`. If that document has no `_id`, or one that can't be decoded, there is no `documentId`. For a pipeline, `path` and `documentId` belong to the document that the pipeline returned.
- **The error doesn't show a value that can't be decoded,** by the rule on [what an error carries](../../design/subjects/errors.md). In place of the value, `details.wirePreview` holds its type and size, as in `string of 9 characters`. Only `cause` can hold the value, if a codec threw an error that isn't structured.
- **What to do stands in `nextActions`:** repair the value, change the field's type, or leave the field out. A codec that knows better brings its own, which replace these. MongoDB can't change an `_id`, so for a wrong one the advice is to find the document by the BSON type of its `_id` and to write a new one in its place, and only the links of the codec are added. `select` can't leave out a field of an included document, so there the advice is to repair that document, or to leave out the include. After a delete there is nothing to repair. After a write, the way to leave the field out is the ORM client's `select`, because the pipeline builder's `findOneAndUpdate` and `findOneAndDelete` can't leave out a field.
- **It says that a document of another model isn't damaged.** Models can share a collection without a discriminator, and each is then read from every document in it. Somebody could otherwise "repair" a correct document. After an insert or a delete it doesn't say so: the inserted document is of this model, and the deleted one is gone.
- **After a write, `details.write` is `'applied'`.** `updateFirst` with an `inc` can fail on a field that it didn't touch, and a retry would count twice. The runtime adds it only if it sent the command to the driver, and not if a middleware answered. `updateAll` reads its documents with a second command, and adds it there under the same condition. Other values can follow, for example for transactions.[^POS-22025]

[^POS-22025]: **POS-22025.** If a document that a stored write returns can't be decoded, the error must have `details.write: 'applied'`. *Applies to:* MongoDB, for `RUNTIME.DECODE_FAILED` after a command that was sent to the driver. Not if a middleware answered in its place.

## Not reached yet

These reads are meant to follow the rule, and don't yet.[^POS-74954]

**Correct documents are read undecoded, too.** The value arrives as the driver gives it, for example as an `ObjectId` object where the editor shows `string`, and nothing checks it:

- **The fields of a variant, read through its base.** With `variant(...)` they are decoded.
- **Embedded models.**
- **A composite type inside itself,** below the first level.
- **A pipeline after a stage such as `group` or `lookup`,** and a field that a pipeline computes.
- **A dotted key in `project`,** such as `'address.label'`. The row type has the dotted key, but MongoDB returns the value inside a document.

**Only a document that doesn't fit passes unnoticed:**

- **A discriminator** with a value that no variant declares.
- **The parameters of a type.** A `Vector(4)` that holds three numbers is returned, because the client has one codec for each type, without its parameters ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version,%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).

**A required value in an optional embedded document, after a dotted key in `addFields`** such as `'address.label'`, reads as `null` if it is missing. This concerns correct documents, too: where a document has no `address`, the stage creates one without the required `city`. So a stored `address` that lacks its `city` passes unnoticed.

An include whose target is a variant also returns the fields of the base as they are stored. The row's type doesn't have them, so this contradicts no type.

## Consequences

- One document that doesn't fit fails a whole page that worked before. The application finds these documents before it deploys, by reading each of them through its client.
- A new enum member is deployed everywhere before its value is written.
- A required field that is added to a collection with documents is written into them before the new contract is deployed.
- A required relation whose two fields have types that are never equal, such as an `authorId String` for an `ObjectId`, never finds a document, so its include always fails. An optional relation would hide the fault, so the error also advises to compare the two types.
- An application that deletes a user first and the posts afterwards fails reads of those posts in between, if they include the author. It deletes the posts first, or declares the relation optional.

## Alternatives considered

- **Return the value, and widen every type** to include `null`, `undefined` and any other value. That is the driver, which `db.raw` offers.
- **Return the value, and report it to a log.** The type stays untrue, and the failure still comes far from its cause.
- **Convert where that is possible,** such as `"5"` to 5. It hides which documents are wrong, and a filter disagrees with what the read shows.
- **Type every included to-one relation as possibly `null`.** Every use of every relation would need a check, and the `?` in the schema would say nothing.
- **Leave out the document whose related document is gone,** as an inner join does. Documents would vanish from a list without a word.
- **A setting that chooses.** Every type would depend on it.
- **Fill missing lists in every collection.** It would hide the defects above. Failing now and filling later breaks nobody, and the reverse would.
- **Fetch `_id` also when `select` leaves it out,** so that the error can always name the document. It changes what a query asks for. A read of whole documents names it.
