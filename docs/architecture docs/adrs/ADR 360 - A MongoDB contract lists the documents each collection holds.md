# ADR 360 — A MongoDB contract lists the documents each collection holds

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** Contract & Schema, MongoDB family
**Builds on:** [ADR 010 — Canonicalization rules](ADR%20010%20-%20Canonicalization%20Rules.md), [ADR 172 — Contract domain-storage separation](ADR%20172%20-%20Contract%20domain-storage%20separation.md), [ADR 309 — Value objects are storage entities](ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md), [ADR 332 — A hash covers what a contract means](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)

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
        "_id":    { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/objectId@1" } },
        "kind":   { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1" } },
        "t":      { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1" } },
        "author": {
          "nullable": true,
          "type": {
            "kind": "document",
            "fields": {
              "name": { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1" } }
            }
          }
        }
      },
      "discriminator": "kind",
      "variants": {
        "article": {
          "fields": {
            "summary": { "nullable": true, "type": { "kind": "scalar", "codecId": "mongo/string@1" } }
          }
        }
      }
    }
  ]
}
```

Storing `title` under another name, or giving it another type, now changes `storage`, and with it the storage hash.

## Decision

**Every MongoDB collection in a contract lists the shapes of the documents it holds, whatever its control policy and whichever source the contract was written in.** Once MongoDB is Generally Available, no Prisma 8 release may change the list it writes for an unchanged schema, because the storage hash covers it, or refuse a list an earlier release wrote. "What may be added later" says what it may do ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

## Why

The storage hash tells the migration system which contract a database matches. A field's stored name and type are facts about the stored documents, as a column's are about a table. Before this decision the hash saw them only through a collection's `$jsonSchema` validator, and two kinds of collection have none: one whose control policy is not `managed`, and every collection of a contract read from a Prisma 6 schema. There, a field stored under a new name left the hash as it was. `db verify` passed, `migration plan` reported no change, and every existing document read as missing the field.

## The format

- **An entry is one kind of root document.** A collection that stores several root models has an entry for each. A collection that stores none has an empty list.
- **Fields are keyed by stored name,** and a field has the form a value object's field has in storage: `nullable`, `type`, and `many`, `dict` and `valueSet` where they apply. A field typed by an enum refers to the storage value set, and one that holds a value object refers to its storage entry. A union type is refused for now.
- **An embedded model is written in place,** as a field of type `document`. It is a tree, because an embedded model belongs to the one model that embeds it. It is `nullable`, since the contract cannot say that an embedded model is required. One stored as `_id` is the exception: every document has an `_id`, so it is not `nullable`. In this family `nullable` means that a value may be absent or null.
- **`discriminator` is the stored name of the field that tells variants apart, and `variants` holds the fields each variant adds,** by discriminator value. The two are written together or not at all. A field that a variant only restates from its base is not repeated.
- **A field that no model maps is listed like any other,** such as one a Prisma 6 schema marks `@ignore` ([ADR 267](ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md#mongodb)). Nothing in the list marks it: whether the application sees a field is no fact about the database. So adding or removing `@ignore` changes nothing here. The model names it instead, in its `storage.unmappedFields` in the domain plane, which the hash does not cover.
- **`_id` is always there.** A model that declares none gets the ObjectId that MongoDB adds. Some contracts have no document that fits, and the builder refuses them: an `_id` that only a variant declares, a list of embedded models stored as `_id`, and a value object stored as `_id` that is optional or a list.
- **No model name appears.** Storage never refers to the domain plane. So renaming a model that keeps its collection, or an embedded model whose field keeps its stored name, changes nothing in storage. Enums and value objects are storage entries with names of their own, and a field refers to them by name. Renaming one changes the hash, as it did before.

The contract builder derives the list, and derives the validator from the same shapes, so the two cannot disagree.

## The normal form

The rules of [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md) apply, in this order:

1. `many: false` and an empty `typeParams` are left out at every depth, variants included. `nullable` is always written.
2. Entries equal to another are written once.
3. The entries are sorted by their compact JSON with sorted keys, compared by UTF-16 code unit.

The list is a set: the order of models, and two models stored alike, mean nothing to the database. An empty list is kept, because an absent key has a meaning of its own.

## What a reader checks

A contract without the key was written by 8.0.1 or earlier, and is read, planned from and run as before. Its models may not have `unmappedFields` either, because nothing would give the type of those fields. The key also decides what the filter of an index means: with it, an object such as `{ "$oid": "…" }` is the BSON value it names, and without it the ordinary object that 8.0.1 sent to MongoDB ([ADR 317](ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md#how-the-planner-pairs-indexes)). Where a collection has the key, a reader refuses the contract unless all of these hold:

1. Every value object and value set a field refers to is in storage, at any depth. A value set of another contract space is not looked up.
2. A field is not both a list and a dictionary.
3. Every entry has an `_id` that is required and not a list.
4. `discriminator` names a required field of the entry that holds one scalar value, `variants` is not empty, and no variant repeats a field of the entry. CLI commands also check that the discriminator is text.
5. Each root model has an entry in its collection with exactly the fields it stores: those that it maps, with the same types, nullability and list settings at every depth, and those that its `unmappedFields` lists. The entry has the same variants, each with exactly the fields that variant adds. A model that neither maps nor lists `_id` has the ObjectId that MongoDB adds. Every entry is that of at least one root model. A later release can loosen this, but could not add it. For `unmappedFields` itself: the model and its base map none of its names, a variant neither lists nor maps a name that its base lists, and an embedded model has no list.
6. CLI commands check that each type accepts its parameters.
7. No stored name is `__proto__`.
8. Each embedded model belongs to the model that embeds it, each variant is in the same namespace of the same contract as its base, and each root and reference is to a model with a collection, as "[10. MongoDB Family](../subsystems/10.%20MongoDB%20Family.md#embedded-documents)" describes.
9. Every `kind` that Prisma writes on a collection, index, validator or options object is there.
10. Every other collection of the contract has the key too. This looks at one contract: an extension's contract may lack the key while the application's has it.
11. The filter of every index holds each BSON value in the one form Prisma writes.

The checks stay inside one contract. A relation that joins on fields may refer to a model of another contract space, and a field may use an enum of one; neither is followed. An embedded model or a variant may not be in another space, because no contract would record its fields. An application runs them when it starts, and it has no codecs to look types up in then, so the two checks that need codecs run in commands only.

## Why the format version stays 1

`documentShapes` and a model's `unmappedFields` are new keys, and `contract.json` stays at `"formatVersion": 1`. [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) makes a changed format a new version, but allows an exception under "What a family below GA writes": until a family is Generally Available, a release may change what only that family writes within the same version, on two conditions. Both hold here:

- **An earlier release refuses the changed file.** 8.0.1 stops with `CONTRACT.VALIDATION_FAILED` and changes nothing.
- **This release reads what an earlier one wrote, with the same meaning.** A contract without the keys is read, planned from and run as before.

The cost is the message. 8.0.1 says "documentShapes must be removed", where a new version would have made it say that a newer release wrote the file. The fix is to upgrade Prisma, not to remove the key.

Once MongoDB is Generally Available, the exception ends, and any change to this format needs a new format version, also one that only accepts more.

## What may be added later

A later release may accept a contract that readers refuse today, or add a key, as long as every existing contract keeps its hash. Such an addition changes a stored format, so once MongoDB is Generally Available it needs a new format version. These additions are foreseen, and the format has room for them:

- **A required embedded model** is written as `"nullable": false`. An embedded model stays optional unless the schema says otherwise.
- **An embedded model with variants** uses the `discriminator` and `variants` of an entry, because an entry and a `document` type have one definition. **A variant that embeds a model** holds a field of type `document`.
- **An embedded model with fields it does not map** lists them in `unmappedFields`, as a root model does.
- **A field of a union type** uses the `union` type that a value object's field can already have in storage. The order of its members still has to be settled.

## Consequences

- A change to a stored field's name, type or nullability changes the storage hash on every collection, as a column change does on SQL.
- A field's codec is recorded, not only its BSON type. Changing `BigInt` to `BigInt(as: number)` gives a new hash and a migration with no operations, as ADR 309 accepts for value objects.
- `contract.d.ts` does not print `documentShapes`, although `contract.json` holds it. In a contract of 500 models, printing it raised TypeScript's check time from 0.60 s to 0.89 s and the whole run from 1.65 s to 2.03 s; in a contract of 10 models it made no difference. No type reads it yet, and printing it later is a compatible addition.
- 8.0.1 refuses a contract that has the key, because its reader rejects unknown keys. A team upgrades together.
- Every MongoDB contract gets a new storage hash when it is next emitted. Contracts already stored keep theirs, because none of them has the key.

## Alternatives considered

- **Feed the models' stored names and types into the hash without storing them.** The planner compares storage, so it could not say what changed. ADR 309 rejected the same for value objects.
- **Store the validator's JSON Schema for every collection, marked as not enforced.** It names BSON types and not codecs, repeats a value object at every place that uses it, and would put a validator in the contract that no database has.
- **Write `documentShapes` only where there is no validator.** Fewer hashes would change. But the planner would have two places to read fields from, and changing a collection's control policy would move them.
- **Call the key `documents`.** In a collection, documents are the data, as rows are in a table. The key describes their shape.
- **One map of fields per collection.** It cannot say which fields appear together when a collection stores several root models or variants.
- **An entry per model, keyed by model name.** Renaming a model would change the hash of a database that did not change.
- **An embedded model as a storage entry of its own.** It would need a name, and the only one there is belongs to the domain plane.
