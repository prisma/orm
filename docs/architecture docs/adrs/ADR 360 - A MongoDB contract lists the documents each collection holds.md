---
type: ADR
title: "A MongoDB contract lists the documents each collection holds"
description: "Every collection in the storage part of a MongoDB contract lists the fields that its documents hold, by stored name, under `documentShapes`. So a renamed or retyped field changes the storage hash, also in a collection without a validator. Each scalar records its codec and the data type that the database stores. The list also holds `@ignore` fields of a Prisma 6 schema. A reader checks the structure, and does not compare the list with the models."
x-presents: [POS-95842, POS-94680, POS-33937, POS-31717]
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

**Every collection in the `storage` of a MongoDB contract lists the shapes of the documents it holds,** whatever its control policy and whichever source the contract was written in.[^POS-95842]

[^POS-95842]: **POS-95842.** Every collection in the `storage` of a MongoDB contract must list the shapes of the documents that it holds, under `documentShapes`. *Applies to:* Every contract that a release after 8.0.1 writes, whatever the control policy of the collection and whichever source the contract was written in. A contract without the list was written by 8.0.1 and stays readable.

**Every scalar in a MongoDB contract's `storage` records its data type beside its codec,** in this list and in value objects.[^POS-94680]

[^POS-94680]: **POS-94680.** Every scalar in the `storage` of a MongoDB contract must record its data type beside its codec. *Applies to:* Fields of documents and of embedded models, and members of value objects, in every contract that has `documentShapes`. The fields of models in the domain part name the codec alone.

## Why

The storage hash tells the migration system which contract a database matches. A field's stored name and type are facts about the stored documents, as a column's are about a table. Without the list, the hash saw them only through a collection's `$jsonSchema` validator, and two kinds of collection have none: one whose control policy is not `managed`, and every collection of a contract read from a Prisma 6 schema. There, a field stored under a new name left the hash as it was. `db verify` passed, `migration plan` reported no change, and every existing document read as missing the field.

**The data type is recorded, although a codec has only one.** A codec says how the application sees a value, and a data type what the database stores: `mongo/date@1` and `mongo/date-instant@1` both store `mongo/date`. A SQL column records both ([ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md)), for reasons that hold here too. The hash then covers what the database stores. And a tool can read it without the codecs, also when the extension that brought a codec has been removed.

## The format

- **An entry is one kind of root document.** A collection that stores several root models has an entry for each. A collection that stores none has an empty list.
- **Fields are keyed by stored name,** and a field has the form that a value object's field has in storage: `nullable`, `type`, and `many`, `dict` and `valueSet` where they apply. A field typed by an enum refers to the storage value set, and one that holds a value object refers to its storage entry. In this family `nullable` means that a value may be absent or null.
- **The data type stands inside `type`,** next to the codec, at every depth. Only `storage` has it: the fields of a model name the codec alone.
- **An embedded model is written in place,** as a field of type `document`. It is a tree, because an embedded model belongs to the one model that embeds it. It is `nullable`, since the contract cannot say that an embedded model is required. One stored as `_id` is not.
- **`discriminator` is the stored name of the field that tells variants apart,** a plain text and not the object with the field's name in code that a model has. `variants` holds the fields each variant adds, by discriminator value. The two are written together or not at all. A field that a variant only restates from its base is not repeated.
- **`_id` is always there.** A model that declares none gets the ObjectId that MongoDB adds.
- **A field that a Prisma 6 schema marks `@ignore` is listed like any other,** and nothing marks it: whether the application sees a field is no fact about the database ([ADR 267](ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md#mongodb)).[^POS-33937] One whose type Prisma 8 can't read is recorded as `mongo/bson@1`, any value, in every release of Prisma 8.[^POS-81723]
- **No model name appears,** because storage never refers to the domain plane. So renaming a model that keeps its collection, or an embedded model whose field keeps its stored name, leaves the list as it is.[^POS-79191] It can still change the hash of a collection that Prisma manages and that stores several root models, because the validator is in the hash too, and its branches follow the names of the models. The validator is to follow the order of this list before MongoDB is Generally Available. Enums and value objects are storage entries with names of their own, so renaming one changes the hash.

[^POS-33937]: **POS-33937.** A field that a Prisma 6 schema marks `@ignore` must be listed in `documentShapes` like any other field. *Applies to:* Every `@ignore` field that is not a relation field, in a collection that stores one root model. Where several models share a collection, the builder refuses the field.
[^POS-81723]: **POS-81723.** An `@ignore` field whose type Prisma 8 cannot read must be recorded as `mongo/bson@1` in every release of Prisma 8. *Applies to:* `DateTime @db.Timestamp` in a Prisma 6 schema, also after a codec for it exists. A type that Prisma 6 does not have is refused.
[^POS-79191]: **POS-79191.** `documentShapes` must not contain the name of a model. *Applies to:* Every entry and every embedded model in it, because storage never refers to the domain part. Enums and value objects are storage entries, and are named.

## The normal form

The rules of [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md) apply, in this order:

1. `many: false` and an empty `typeParams` are left out at every depth, variants included. `nullable` is always written.
2. Entries equal to another are written once.
3. The entries are sorted by their compact JSON, compared by UTF-16 code unit. The keys in it stand in the order of ADR 010, step 5: names that are array indexes come first, in numeric order, so an entry with the fields `9` and `10` has them in this order.

[^POS-24320]

[^POS-24320]: **POS-24320.** The normal form of `documentShapes` must be a set: entries equal to another are written once, and the rest are ordered by content. *Applies to:* Every collection of a MongoDB contract, after `many: false` and an empty `typeParams` are left out at every depth. An empty list is kept.

The list is a set: the order of models, and two models stored alike, mean nothing to the database. An empty list is kept, because an absent key has a meaning of its own.

## What a reader checks

A contract without the key was written by 8.0.1, and is read, planned from and run as before. Where a collection has the key, a reader checks the structure and what storage can answer by itself: every collection of the contract has the key, `discriminator` and `variants` stand together, the discriminator is one of the entry's fields, no variant repeats a field of its entry, each value object and value set that a field names exists, and every scalar has its data type. Commands also check that a codec they know represents that data type.[^POS-95745]

[^POS-95745]: **POS-95745.** A reader must refuse a MongoDB contract whose `documentShapes` storage alone shows to be wrong. *Applies to:* A list that only some collections have, `discriminator` without `variants` or the reverse, a discriminator that is no field of its entry, a variant that repeats a field of its entry, a missing value object or value set, and a scalar without its data type. Commands also refuse a data type that a codec they know does not represent.

**The list is not compared with the models.** The one contract builder derives it from them, so no release writes a list that contradicts them. Whoever reads a stored contract checks only its structure ([Data contract](../../design/subjects/data-contract.md)).[^POS-31717]

[^POS-31717]: **POS-31717.** Whoever reads a MongoDB contract must not refuse it because its `documentShapes` differ from its models. *Applies to:* Every reader of a stored contract. It checks the structure, and what storage can answer by itself.

While MongoDB is below GA, the key needs no new format version, because 8.0.1 refuses a file that has it, as [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md#what-only-a-family-or-target-below-ga-writes) asks. So a team upgrades together.

## What may change later

Once MongoDB is Generally Available, a contract source that has not changed must give the same list in every release of Prisma 8 ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). So the codec that is chosen for each type is final, and so is the data type of each codec.

**A later release can add only what no schema can say today.** An absent key then means "the schema didn't say it", and every existing contract keeps its hash. What a schema can say today and the list leaves out, such as a comment or a default that the client generates, can't be added within Prisma 8.[^POS-54782]

[^POS-54782]: **POS-54782.** Once MongoDB is Generally Available, a release may add to `documentShapes` only what no schema could say before. *Applies to:* Every release of Prisma 8 after that. Such an addition needs a new format version.

A reader accepts three forms that no release writes yet: an embedded model with `"nullable": false`, an embedded model with variants, and a variant that embeds a model. That it accepts them does not mean that they may be written: using one after GA needs a new format version, as any other addition does. A field of a union type is refused, and the order of its members has to be settled before it is allowed.

## Consequences

- Changing `BigInt` to `BigInt(as: number)` gives a new hash and a migration without operations, because the codec changes and the data type stays. [ADR 309](ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md) accepts the same for value objects.
- Removing `@ignore` from a field that is recorded as any value can change the storage, without an operation.
- `contract.d.ts` prints neither the list nor the data types. In a contract of 500 models, printing the list raised TypeScript's check time from 0.60 s to 0.89 s. No type reads it yet, and printing it later is a compatible addition.
- Every MongoDB contract gets a new storage hash when it is next emitted. Contracts already stored keep theirs, because none of them has the key.

## Alternatives considered

- **Put the models' stored names and types into the hash without storing them.** The hash is computed from `storage` alone, and commands compute it again from the file. So this needs a change to the framework, and nobody could tell a file of 8.0.1 from a new one.
- **Store one digest of the fields for each collection.** The derivation and its normal form would be just as final. A review would not show what changed, and nothing could read the fields from storage.
- **Write the list only where there is no validator.** Fewer hashes would change. But a validator names BSON types, so a change from `DateTime` to `Date` would keep the hash where there is one, and `migration plan` stops at equal hashes. A validator for every collection, marked as not enforced, has the same gap.
- **Record the codec alone.** It works as long as every codec is registered. But no plan could tell what the codec of a removed extension stored, and adding the data type after GA would change every hash.
- **One map of fields per collection.** It cannot say which fields appear together when a collection stores several root models or variants.
- **Name a model's unmapped fields in the domain plane.** It is needed only where several models share a collection, which no contract source can write together with an unmapped field. It can be added without changing a hash.
