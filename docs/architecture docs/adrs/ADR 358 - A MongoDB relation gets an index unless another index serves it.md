# ADR 358 — A MongoDB relation gets an index unless another index serves it

**Status:** Accepted
**Date:** 2026-12-24
**Builds on:** [ADR 161 — Explicit foreign key constraint and index configuration](ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md), [ADR 173 — Polymorphism via discriminator and variants](ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md), [ADR 306 — One plain-data definition and one builder per family](ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md), [ADR 317 — MongoDB indexes carry their names](ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md)

## At a glance

This Prisma 8 schema for MongoDB declares a relation and no index:

```prisma
model User {
  id    ObjectId @id @map("_id")
  posts Post[]

  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  authorId ObjectId
  author   User     @relation(fields: [authorId], references: [id])

  @@map("posts")
}
```

`contract emit` writes the index the relation needs into `contract.json`, on the `posts` collection:

```json
"indexes": [
  { "keys": [{ "direction": 1, "field": "authorId" }], "kind": "mongo-index", "name": "authorId_1" }
]
```

`migration plan` then plans a `createIndex` for it, like for any other index in the contract.

## Decision

One side of a relation holds the join fields: the side written with `fields:` in PSL or `rel.belongsTo` in TypeScript. On a model stored in a collection, that side gets an ascending index on the stored names of those fields, in the order written. A relation on `orgId` and `userId` gets `orgId_1_userId_1`. The contract states the index with its name, as it states one the user wrote.

A relation gets no index when:

- it says `index: false`;
- its only join field is stored as `_id`, which MongoDB always indexes;
- another index of the collection already serves it, as described below;
- one document of the collection can hold two of its join fields as lists. That is so for `fields: [orgIds, authorIds]` when both are lists. It is also so when they are not both lists on this model but are on another variant, because the index covers the whole collection. A document can have [at most one list among the fields of a compound index](https://www.mongodb.com/docs/manual/core/indexes/index-types/index-multikey/#compound-multikey-indexes), so the index would make inserts fail. `index: true` does not change this, and is ignored there;
- its collection's control policy is `external` or `observed`, which means that Prisma does not manage the collection, and the relation does not say `index: true`.

`index: true` matters only on a collection with another policy than `managed`, the default (see "Collections with another control policy"). Under every policy it adds nothing in the second, third and fourth case above.

This holds for Prisma 8 schemas in both languages. A contract read from a Prisma 6 schema gets no index, because it describes the database Prisma 6 built.

## Why

`include('posts')` on users looks up posts by `authorId`. Without an index on `authorId`, MongoDB reads the whole `posts` collection. It can read it once for each user in the result: MongoDB 7.0 does, and 8.0, 8.3 and 9.0 do when the collection is large. The schema gives no sign of it, and the query is slow only once the collection has grown.

On SQL databases a relation already gets an index on its foreign key. ADR 161 decided that, and that the contract states the index as an entry of its own. A person or an agent who knows Prisma from PostgreSQL expects the same from the same relation on MongoDB.

The [vision](../../design/00-purpose/vision.md) asks for explicit behaviour, never magic. The index is explicit: it is an entry in `contract.json` and an operation in the migration, where it can be read, and `index: false` leaves it out.

## When another index serves a relation

MongoDB runs an include as a `$lookup`, a stage that finds the documents whose join field equals the parent's key. It has to be able to use the index for every document it looks for: a sparse index, for example, leaves out documents without the field. So an index serves a relation when both of these hold:

- **Its keys fit.** Either its first keys are the relation's join fields, in the same order, and all its keys are ascending or descending, with no wildcard key such as `title.$**`. Or it is a hashed index on the relation's one join field.
- **It holds the documents and compares them alike.** It is not sparse and has no filter. It has the same collation as its collection, the rule MongoDB compares text by. An index that writes no collation takes its collection's, and the locale `simple` is the same as no collation. An option written with the default that every locale has (`strength: 3`, `caseLevel: false`, `numericOrdering: false`, `maxVariable: 'punct'`) or most have (`caseFirst: 'off'`, `alternate: 'non-ignorable'`, `normalization: false`, `backwards: false`) counts as left out, because MongoDB refuses the relation's index beside such an index. In the few locales with another default, such as `fr_CA` with `backwards: true`, the rule can therefore take an index for one that serves the relation although its collation differs. That costs a slow include, while the opposite mistake would stop a migration.

One filter is allowed. An index the user writes on a variant holds only that variant's documents, and it serves that variant's relation, because an include of that relation looks only for them (see "A relation on a variant").

| Index beside a relation on `authorId` | Does it serve the relation? |
| --- | --- |
| `@@index([authorId])` | Yes |
| `@@index([authorId, sort(createdAt, Desc)])` | Yes, `authorId` is its first key |
| `@@unique([authorId])` | Yes |
| `@@index([authorId], type: "hashed")` | Yes |
| `@@index([createdAt, authorId])` | No, `authorId` is not its first key |
| `@@index([authorId], sparse: true)` | No. In our runs, where some parents had no key, MongoDB 8.0 and 8.3 did not use it for the `$lookup` of an include. 7.0 and 9.0 used it, but read the whole collection for each parent whose key is null or missing |
| `@@index([authorId], filter: "{\"status\": \"live\"}")` | No. It leaves out the documents with another `status`, and an include has to find those too |
| `@@index([authorId], collationLocale: "en")` | No, when the collection has another collation or none. None of 7.0, 8.0, 8.3 and 9.0 can look up text in it, and 8.3 and 9.0 do not use it for an ObjectId either when the parent's key is its `_id`. The exception is an include that starts from a collection with that collation, as described below |

**An include compares text by the default collation of the collection it starts from,** here `users`, not by that of `posts`. When both have the same one, or none, the relation's index serves the include. When they differ and the join fields hold text, it does not: MongoDB then reads the whole index or collection for each parent. The rule does not look at the parent's collation. The relation's index still serves queries on `posts` itself, which compare by the collation of `posts`. For the include, write a second index on the same fields, with a name and the collation of `users`, or `simple` when `users` has none. MongoDB 7.0, 8.0, 8.3 and 9.0 then use that one.

**A longer index is enough,** because an index that is only the beginning of another one costs writes and serves nothing the longer one does not. If the user later removes the longer index, the next plan creates the relation's own. The index of another relation counts too: when one relation joins on `orgId` and `userId`, a second relation on `orgId` alone gets no index of its own.

**The same fields in another order are not enough.** With `@@index([userId, orgId])`, a relation on `orgId` and `userId` still gets `orgId_1_userId_1`. MongoDB could use either one to look up both fields. But only the relation's own index also serves a lookup by its first field alone, and the rule stays one sentence: the index begins with the relation's fields, in their order.

The ORM's `include` does not support a relation on several fields yet. Its index already serves queries that filter on those fields.

This differs from SQL (ADR 161) in three ways:

| | SQL | MongoDB |
| --- | --- | --- |
| Which index makes the relation's own unnecessary | One on exactly the same columns | One that begins with the same fields |
| `index:` on the relation | `true`, `false` or the name of the index that serves it, which the foreign key entry records | `true` or `false`; the contract has no foreign key entry to record a name in |
| Where TypeScript writes it | `rel.belongsTo(User, { … }).sql({ fk: { index: false } })`, as an option of the foreign key | `rel.belongsTo(User, { …, index: false })`, because MongoDB has no foreign key |

## The name

The index has MongoDB's default name, such as `authorId_1` (ADR 317). An index the user wrote can have that name and not serve the relation. The schema is then refused, at the relation. The message offers a way out that depends on that index:

| The index that has the name | What the message offers |
| --- | --- |
| Not unique, such as `@@index([authorId], sparse: true)` | Give it another name, with `map:` in PSL or the option `name` in TypeScript |
| Unique, such as `@@unique([authorId], sparse: true)` | Keep it, and write a plain index with a name of its own for the relation, such as `@@index([authorId], map: "authorId_lookup")`. Renaming the unique index would drop it and build it again, and nothing would refuse a repeated value in between |

In both cases the message also offers `index: false` on the relation. Removing the written index works too, when nothing else needs it.

No second name is invented for the relation's index. It would change when another index appears, and MongoDB cannot rename an index: it would be dropped and built again (ADR 317).

**The database can have the index under another name,** because somebody built it by hand. The contract does not know about it, so a migration tries to create `authorId_1` and stops: MongoDB does not hold two indexes with the same keys and options. Writing the index in the schema with the name it has settles that: it serves the relation, and `db migrate` skips its creation.

## A relation on a variant

`Article` and `Video` are variants of `Post`, stored in one collection, and each declares a relation on `ownerId`:

```prisma
model Post {
  id   ObjectId @id @map("_id")
  kind String

  @@discriminator(kind)
  @@map("posts")
}

model Article {
  ownerId ObjectId
  owner   User     @relation(fields: [ownerId], references: [id])

  @@base(Post, "article")
}

model Video {
  ownerId ObjectId
  owner   User     @relation(fields: [ownerId], references: [id])

  @@base(Post, "video")
}
```

The collection gets one index, `ownerId_1`, without a condition, and both relations share it. An index the user writes on a variant is different: it gets the variant's condition, such as `kind` equal to `article`, and holds only the variant's documents (ADR 173). If relation indexes had that condition, these two would be two different indexes with one name.

An `@@index([ownerId])` written on `Article` serves the relation of `Article`, but not the one of `Video`. The relation of `Video` then needs its own `ownerId_1`, and the schema is refused as described above. The message offers another name for the written index, which works. Removing it is better here: both relations then share the one they get.

When the index on `Article` is unique, the message offers `Video` a plain index of its own, `Video_ownerId_lookup`. The name begins with the model because an index written on a variant gets that variant's condition. If a third variant, `Audio`, has the same relation, `Video` and `Audio` each need a plain index, and the two are different indexes: `Video_ownerId_lookup` and `Audio_ownerId_lookup`.

An index built by hand has no such condition, so writing it on a variant would describe another index. It cannot be written on `Post` either, which does not have the field. Each relation that uses the field says `index: false` instead, and the index in the database keeps serving them.

## Collections with another control policy

A collection's control policy ([ADR 224](ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)) says what Prisma may change in it. `managed` is the default. With another policy, Prisma does not add an index to a collection that exists, but `db verify` compares the contract with the database all the same. It would report the relation's index as missing, although nobody wrote it.

| Policy | What Prisma does with the collection | The relation's index |
| --- | --- | --- |
| `managed` | Creates and changes it | Added |
| `tolerated` | Creates it with its indexes when it does not exist, and otherwise leaves it as it is | Added, and `contract emit` warns that `db verify` fails if the collection exists without it |
| `external`, `observed` | Nothing | Not added, unless the relation says `index: true` |

On a `tolerated` collection, `index: true`, `index: false` or an index that serves the relation stops the warning. `rel.belongsTo(User, { …, index: true })` says, for example, that every database has the index or gets it with the collection.

On an `external` or `observed` collection, `index: true` states that the database has the index, and `db verify` then checks it.

A default policy of `external` governs every collection, whatever policy a model sets, so that a mistake in one model cannot make Prisma change a database it does not own ([ADR 224](ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md#the-external-namespace-safety-floor)). A default of `observed` is an ordinary default: a model marked `managed` under it is managed, and its relations get their indexes.

The policy has to be in the contract when `defineContract` builds it. A policy applied afterwards would change which indexes should have been added, and the built contract does not say which of its indexes were derived and which the user wrote. So the config helpers `typescriptContract` and `typescriptContractFromPath` refuse a `defaultControlPolicy` that would change the policy of a finished contract, and say to write it in `defineContract`.

## Where it happens

Each contract source produces a plain-data definition, and one builder turns it into the contract (ADR 306). The sources of a Prisma 8 schema, PSL and `defineContract`, call `prepareIndexes` in `@internal/mongo-contract-ts` between the two. It runs these steps in order:

1. `nameIndexes` gives each index written without a name its default name, so that the next step can compare names.
2. `addRelationIndexes` adds the relation indexes, or returns the relations it refuses.
3. `mergeRedundantIndexes` removes an index when another with the same name makes it unnecessary: an identical one, or a unique one that is otherwise identical.

The steps are not in the builder, because the Prisma 6 reader uses the builder and [ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md) forbids deriving an index there.

The types keep the steps apart:

- Only the definition `prepareIndexes` takes can hold a relation's `index: true` or `false`. The builder's type does not accept that definition, so a source cannot skip the step by mistake.
- The index for a variant's relation is marked as covering the collection, which tells the builder not to add the variant's condition. The type a source writes indexes with does not have that mark.

The Prisma 6 reader asks the same module which indexes its relations lack, by the same rule. `contract emit` lists them in one warning: each `@@index` line to add to the Prisma 6 schema, with the relations it serves.

## Consequences

- A relation's index is part of the contract's storage hash, which identifies the contract a database matches, like any index. Adding or removing it changes the hash.
- An `@@index([authorId])` beside the relation can usually be removed without changing the contract, because the relation then gets the same index. That is not so on a variant, on an `external` or `observed` collection, when the relation says `index: false`, or when another index also serves the relation. On a `tolerated` collection, removing it brings the warning.
- Each index costs time on every write to the collection. A relation that is never read from the other side can say `index: false`.
- Nothing checks the referenced side: `references: [slug]` needs an index on `slug`, and the schema has to state it.
- `rel.hasMany` in TypeScript without a matching `rel.belongsTo` gives no index, because only the side with the join fields does.

## Alternatives considered

- **Only warn about a relation without an index.** The slow read then stays for everyone who does not read warnings.
- **Add the index unless one is on exactly the same fields, as on SQL.** It would build `authorId_1` beside `authorId_1_createdAt_-1`, which serves the same lookups.
- **Limit a variant's relation index to the variant.** See "A relation on a variant".
- **Add the index whatever the collection's control policy.** `db verify` would report an index that nobody wrote and that Prisma will not create.
