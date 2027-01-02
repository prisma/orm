---
type: ADR
title: "A MongoDB contract lists the documents each collection holds"
description: "Every collection in the storage part of a MongoDB contract lists the fields that its documents hold, by stored name, under `documentShapes`. So a renamed or retyped field changes the storage hash, also in a collection without a validator. In a collection of several models, only a rename or replacement of a model in the same step can hide it. Each scalar records its codec and the data type that the database stores. The list also holds `@ignore` fields of a Prisma 6 schema."
x-presents: [POS-95842, POS-94680, POS-81723]
x-belongs-to: "/design/subjects/data-contract.md"
x-concerns:
  - "/design/subjects/databases/mongodb.md"
---

# ADR 360 — A MongoDB contract lists the documents each collection holds

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-31
**Domain:** Contract & Schema, MongoDB family
**Builds on:** [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md), [ADR 172](ADR%20172%20-%20Contract%20domain-storage%20separation.md), [ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md), [ADR 309](ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md), [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)

## At a glance

`Post` is stored in the collection `posts`. `Article` is a variant of it, and an `Author` is embedded in each post:

```ts
const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    kind: field.scalar(type.String()),
    title: field.scalar(type.String()).mongo({ field: 't' }),
  },
  relations: { author: rel.hasOne('Author') },
  discriminator: { field: 'kind', variants: { Article: { value: 'article' } } },
});
const Article = model('Article', { base: Post, fields: { summary: field.scalar(type.String()).optional() } });
const Author = model('Author', { owner: Post, fields: { name: field.scalar(type.String()) } });
```

The contract's `storage` lists the documents that `posts` holds, under `documentShapes`:

```json
"posts": {
  "kind": "mongo-collection",
  "documentShapes": [
    {
      "fields": {
        "_id":  { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/objectId@1", "dataType": "mongo/objectid" } },
        "kind": { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } },
        "t":    { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } },
        "author": {
          "nullable": true,
          "type": {
            "kind": "document",
            "fields": {
              "name": { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } }
            }
          }
        }
      },
      "discriminator": "kind",
      "variants": {
        "article": {
          "fields": {
            "summary": { "nullable": true, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } }
          }
        }
      }
    }
  ]
}
```

Storing `title` under another name, or giving it another type, changes `storage`, and with it the storage hash.

## Decision

**Every collection in the `storage` of a MongoDB contract lists the shapes of the documents it holds,** whatever its control policy and whichever source the contract was written in.[^POS-95842] The contract of Prisma's own collections stays as 8.0.1 released it, without the list, because a released hash of theirs never changes ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).

[^POS-95842]: **POS-95842.** Every collection in the `storage` of a MongoDB contract must list the shapes of the documents that it holds, under `documentShapes`. *Applies to:* Every contract that a release after 8.0.1 writes, whatever the control policy of the collection and whichever source the contract was written in. One exception: the contract of Prisma's own collections stays as 8.0.1 released it. A contract without the list was written by 8.0.1 and stays readable.

**Every scalar in a MongoDB contract's `storage` records its data type beside its codec,** in this list, at every depth, and in value objects. The fields of a model name the codec alone.[^POS-94680]

[^POS-94680]: **POS-94680.** Every scalar in the `storage` of a MongoDB contract must record its data type beside its codec. *Applies to:* Fields of documents and of embedded models, and members of value objects, in every contract that has `documentShapes`. The fields of models in the domain part name the codec alone.

## Why

The storage hash tells the migration system which contract a database matches. A field's stored name and type are facts about the stored documents, as a column's are about a table. Without the list, the hash saw them only through a collection's `$jsonSchema` validator, and two kinds of collection have none: one whose control policy is not `managed`, and every collection of a contract read from a Prisma 6 schema. There, a field stored under a new name left the hash as it was. `db verify` passed, `migration plan` reported no change, and every existing document read as missing the field.

**The data type is recorded, although a codec has only one.** A codec says how the application sees a value, and a data type what the database stores: `mongo/date@1` and `mongo/date-instant@1` both store `mongo/date`. A SQL column records both ([ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md)), for reasons that hold here too: the hash covers what the database stores, and a tool can read it without the codecs, also when the extension that brought a codec is gone.

## The format

- **An entry describes the documents of one root model.** A collection that stores several root models has one for each, in the order of the models' names, also when two are equal. One that stores none has an empty list.
- **Fields are keyed by stored name,** and a field has the form that a value object's field has in storage. In this family `nullable` means that a value may be absent or null.
- **An embedded model is written in place,** as a field of type `document`. It is `nullable`, since the contract cannot say that an embedded model is required. One stored as `_id` is not.
- **`discriminator` is the stored name of the field that tells variants apart,** a plain text and not the object that a model has. `variants` holds the fields each variant adds, by discriminator value. A field that a variant only restates from its base is not repeated.
- **`_id` is always there.** A model that declares none gets the ObjectId that MongoDB adds.
- **A field that a Prisma 6 schema marks `@ignore` is listed like any other,** unless another field maps the same stored name ([ADR 267](ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md#mongodb)). One whose type Prisma 8 can't read is recorded as `mongo/bson@1`, any value, in every release of Prisma 8.[^POS-81723]

[^POS-81723]: **POS-81723.** A field that a Prisma 6 schema marks `@ignore` must be listed in `documentShapes` like any other, and as `mongo/bson@1` if Prisma 8 cannot read its type. *Applies to:* Every release of Prisma 8, also after a codec for the type exists. `DateTime @db.Timestamp` is the only such type. The model must be the one root model of its collection, otherwise the contract builder refuses the field. If another field maps the same stored name, only that one is listed. A type that Prisma 6 does not have is refused, too, and an ignored relation field stores nothing.

**The order of the entries has a meaning, so nobody may sort them or write equal ones once.** Entry *n* belongs to the collection's *n*th root model, with the names sorted by UTF-16 code unit, as keys are. The names themselves aren't written. Take three models of one collection: `A` and `B` store `x` as an `Int`, and `C` stores it as a `String`. If `B` becomes a `String`, too, the documents of `B` no longer fit. A sorted set would stay the same, and with it the hash. In the order of the names, the second entry changes. As long as the root models keep their names, and none is added or removed, every change to what one of them stores changes the list or the value object it names.[^POS-84266]

[^POS-84266]: **POS-84266.** A collection's `documentShapes` must have one entry for each root model, in the order of the models' names, also when entries are equal. *Applies to:* Every MongoDB contract that has `documentShapes`. The names are sorted by UTF-16 code unit and not written. No normal form sorts the entries or merges equal ones, and the branches of the validator have the same order.

- **What it costs:** in a collection of several root models, a rename that changes the order of the names changes the hash if the entries that move differ. So does adding or removing a model that stores the same as another. No document changes, but each database needs a migration, which at most updates the validator, or a new signature. In a collection with one root model, no rename changes the hash.
- **What stays hidden:** a change that is made together with a rename, or with one model replaced by another. If `A` with an `Int` and `B` with a `String` exchange their types and `A` becomes `Z` in the same step, the list is the same as before.
- **A reader can't see that the order is wrong.** The contract builder is responsible for it. Whoever writes a contract in another way gets it from `collectionDocumentShapesOf`.
- **The branches of a collection's validator have the same order,** so branch *n* describes entry *n*.

**The rest of the normal form is that of [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md).** `many: false` and an empty `typeParams` are left out. Keys stand in the order of step 5 there, so an entry with the fields `9` and `10` has them in this order. An empty list is kept, because an absent key means that 8.0.1 wrote the contract.

## What a reader checks

A contract without the key is read, planned from and run as before. Where a collection has it, a reader checks the structure and refuses what storage alone shows to be wrong, such as a list that only some collections have.[^POS-95745] The list is not compared with the models: the one contract builder derives it from them, so no release writes a list that contradicts them.

[^POS-95745]: **POS-95745.** A reader must refuse a MongoDB contract whose `documentShapes` storage alone shows to be wrong. *Applies to:* A list that only some collections have, `discriminator` without `variants` or the reverse, a discriminator that is no field of its entry, a variant that repeats a field of its entry, a field that is both a list and a dictionary, a missing value object or value set, and a scalar without its data type. Commands also refuse a data type that a codec they know does not represent.

While MongoDB is below GA, the key needs no new format version, because 8.0.1 refuses a file that has it ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md#what-only-a-family-or-target-below-ga-writes)).

## What may change later

**Once MongoDB is Generally Available, a contract source that has not changed gives the same list in every release of Prisma 8** ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). So the codec for each type is final, and so is the data type of each codec. A later release can add only what no schema can say today: an absent key then means "the schema didn't say it". What a schema can say today and the list leaves out, such as a comment or a default that the client generates, can't be added within Prisma 8.[^POS-54782]

[^POS-54782]: **POS-54782.** Once MongoDB is Generally Available, an unchanged contract source must give the same `documentShapes` in every release, and a release may add only what no schema could say before. *Applies to:* Every release of Prisma 8 after that. So the codec for each type and the data type of each codec are final. An addition needs a new format version.

A reader accepts forms that no release writes, such as an embedded model with `"nullable": false`, an embedded model with variants, and a variant that embeds a model. Using one after GA needs a new format version, as any other addition does. A field of a union type is refused in `documentShapes`, though not as a member of a value object, and the order of its members has to be settled before it is allowed.

## Consequences

- `contract.d.ts` prints neither the list nor the data types. In a contract of 500 models, printing the list raised TypeScript's check time from 0.60 s to 0.89 s. No type reads it yet, and printing it later is a compatible addition.
- Removing `@ignore` from a field that is recorded as any value can change the storage, without an operation.

## Alternatives considered

- **Put the models' stored names and types into the hash without storing them.** The hash is computed from `storage` alone, and commands compute it again from the file. So this needs a change to the framework, and nobody could tell a file of 8.0.1 from a new one.
- **Store one digest of the fields for each collection.** The derivation and its normal form would be just as final. A review would not show what changed, and nothing could read the fields from storage.
- **Write the list only where there is no validator.** Fewer hashes would change. But a validator names BSON types, so a change from `DateTime` to `Date` would keep the hash where there is one, and `migration plan` stops at equal hashes. A validator for every collection, marked as not enforced, has the same gap.
- **Record the codec alone.** It works as long as every codec is registered. But no plan could tell what the codec of a removed extension stored, and adding the data type after GA would change every hash.
- **A sorted set of entries.** The hash would never depend on the names of models. But the list hides a change of one model if another model already stores the same, as in the example above, and two models that exchange types or stored names.
- **One entry for each root model, sorted by content.** It shows the change of one model, and no rename changes it. But it still hides an exchange between two models.
- **Write the models' names into the list.** It would show every change, also one together with a rename. But each rename of a model would change the hash, in every collection, although nothing in the database changed.
- **One map of fields per collection.** It cannot say which fields appear together when a collection stores several root models or variants.
- **Name a model's unmapped fields in the domain plane.** It is needed only where several models share a collection, and can be added without changing a hash.
