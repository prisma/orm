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

Each relation that holds the join fields, written with `fields:` in PSL or `rel.belongsTo` in TypeScript, gets an ascending index on the stored names of those fields, in the order written. A relation on `orgId` and `userId` gets `orgId_1_userId_1`. The contract states the index with its name, as it states one the user wrote.

A relation gets no index when:

- it says `index: false`;
- its only join field is stored as `_id`, which MongoDB always indexes;
- more than one of its join fields is a list, because MongoDB cannot index two lists of one document, so the index would make writes fail;
- another index of the collection already serves it, as described below;
- its collection's control policy is `external` or `observed`, which means that Prisma does not manage the collection, and the relation does not say `index: true`.

On a `managed` collection, the default, `index: true` only writes out what happens anyway. What it does under the other policies is described below. It adds nothing when another index already serves the relation.

This holds for Prisma 8 schemas in both languages. A contract read from a Prisma 6 schema gets no index, because it describes the database Prisma 6 built.

## Why

`include('posts')` on users looks up posts by `authorId`. Without an index on `authorId`, MongoDB reads the whole `posts` collection. It can read it once for each user in the result: MongoDB 7.0 does, and 8.0, 8.3 and 9.0 do when the collection is large. The schema gives no sign of it, and the query is slow only once the collection has grown.

On SQL databases a relation already gets an index on its foreign key. ADR 161 decided that, and that the contract states the index as an entry of its own. A person or an agent who knows Prisma from PostgreSQL expects the same from the same relation on MongoDB.

The vision asks for explicit behaviour, never magic. The index is explicit: it is an entry in `contract.json` and an operation in the migration, where it can be read, and `index: false` leaves it out.

## When another index serves a relation

An include has to be able to use the index for every document it looks for. So an index serves a relation when both of these hold:

- Its first keys are the relation's join fields, in the same order, and all its keys are ascending or descending and none is a wildcard. Or it is a hashed index on the relation's one join field.
- It is not sparse, has no filter, and compares text by the same collation as its collection. An index that writes no collation takes the collection's, and `simple` is the same as none. One filter is allowed: an index with a variant's own condition serves a relation of that variant (see "A relation on a variant").

| Index beside a relation on `authorId` | Does it serve the relation? |
| --- | --- |
| `@@index([authorId])` | Yes |
| `@@index([authorId, sort(createdAt, Desc)])` | Yes, `authorId` is its first key |
| `@@unique([authorId])` | Yes |
| `@@index([authorId], type: "hashed")` | Yes |
| `@@index([createdAt, authorId])` | No, `authorId` is not its first key |
| `@@index([authorId], sparse: true)` | No. MongoDB 8.0 and 8.3 do not use a sparse index for the `$lookup` an include sends, whatever the parents hold. 7.0 and 9.0 use it, but read the whole collection for a parent whose own key is null or missing |
| `@@index([authorId], filter: "{\"status\": \"live\"}")` | No, it leaves out documents that an include has to find, so MongoDB does not use it for the include |
| `@@index([authorId], collationLocale: "en")` | No, when the collection has another collation or none. An include compares by the collection's collation, and none of 7.0, 8.0, 8.3 and 9.0 uses the index to look up text. 8.3 and 9.0 do not use it for an ObjectId either |

The index of another relation counts too. When one relation joins on `orgId` and `userId`, a second relation on `orgId` alone gets no index of its own.

An index on the same fields in another order does not count. The relation's own index then also serves lookups by its first field alone.

The ORM's `include` does not support a relation on several fields yet. Its index already serves queries that filter on those fields.

This differs from SQL (ADR 161) in two ways:

| | SQL | MongoDB |
| --- | --- | --- |
| Which index makes the relation's own unnecessary | One on exactly the same columns | One that begins with the same fields |
| `index:` on the relation | `true`, `false` or the name of the index that serves it, which the foreign key entry records | `true` or `false`; the contract has no foreign key entry to record a name in |

An index that is only the beginning of another one costs writes and serves nothing the longer one does not. If the user later removes the longer index, the next plan creates the relation's own.

## The name

The index has MongoDB's default name, such as `authorId_1` (ADR 317). An index the user wrote can have that name and not serve the relation, for example `@@index([authorId], sparse: true)`. The schema is then refused, at the relation. The message names two ways out: give the other index a name, with `map:` in PSL or the option `name` in TypeScript, or write `index: false` on the relation. When the other index is unique, such as `@@unique([authorId], sparse: true)`, renaming it would drop it and build it again, and nothing would refuse a repeated value in between. The message then offers a plain index with a name of its own for the relation, such as `@@index([authorId], map: "authorId_lookup")`, in place of the renaming. The unique index stays as it is. On a variant the offered name begins with the model, such as `Video_ownerId_lookup`: an index written on a variant has the variant's condition, so two variants need two indexes with two names. No second name is invented, because it would change when another index appears, and MongoDB cannot rename an index: it would be dropped and built again (ADR 317).

## A relation on a variant

`Article` and `Video` are variants of `Post`, stored in one collection, and each declares a relation on `ownerId`:

```prisma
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

The collection gets one index, `ownerId_1`, without a condition, and both relations share it. An index the user writes on a variant is different: it gets the variant's condition and holds only the variant's documents (ADR 173). If relation indexes had that condition, these two would be two different indexes with one name.

An `@@index([ownerId])` written on `Article` serves the relation of `Article`, but not the one of `Video`. The relation of `Video` then needs its own `ownerId_1`, and the schema is refused as described above, until the written index has another name.

## Collections with another control policy

A collection's control policy ([ADR 224](ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)) says what Prisma may change in it. `managed` is the default. With another policy, Prisma does not add an index to a collection that exists, but `db verify` compares the contract with the database all the same, and would report an index nobody wrote.

| Policy | What Prisma does with the collection | The relation's index |
| --- | --- | --- |
| `managed` | Creates and changes it | Added |
| `tolerated` | Creates it with its indexes when it does not exist, and otherwise leaves it as it is | Added, and `contract emit` warns that `db verify` fails if the collection exists without it |
| `external`, `observed` | Nothing | Not added, unless the relation says `index: true` |

`index: true`, `index: false` or an index that serves the relation stops the warning. When the contract's default policy is `external`, it governs every collection, whatever policy a model sets.

## Where it happens

Each contract source produces a plain-data definition, and one builder turns it into the contract (ADR 306). `addRelationIndexes` in `@internal/mongo-contract-ts` is a step between the two that the Prisma 8 sources call, PSL and `defineContract`. It runs after `nameIndexes`, which gives unnamed indexes their default names, so that it can compare names. It runs before `mergeRedundantIndexes`, which removes repeated indexes. It is not in the builder, because the Prisma 6 reader uses the builder and [ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md) forbids deriving an index there.

The step reads each relation's `index: true` or `false` and leaves it out of the definition it returns, so the builder never sees it. It marks an index for a variant's relation with `coversCollection`, which tells the builder not to add the variant's condition.

The Prisma 6 reader asks the same module which indexes its relations lack, by the same rule. `contract emit` lists them in one warning: each `@@index` line to add to the Prisma 6 schema, with the relations it serves.

## Consequences

- A relation's index is part of the storage hash, like any index. Adding or removing it changes the hash.
- `@@index([authorId])` only repeats the relation's index when the collection is managed and the model is not a variant. It can then be removed from the schema without changing the contract.
- Each index costs time on every write to the collection. A relation that is never read from the other side can say `index: false`.
- Nothing checks the referenced side: `references: [slug]` needs an index on `slug`, and the schema has to state it.
- `rel.hasMany` in TypeScript without a matching `rel.belongsTo` gives no index, because only the side with the join fields does.

## Alternatives considered

- **Only warn about a relation without an index.** The slow read then stays for everyone who does not read warnings.
- **Add the index unless one is on exactly the same fields, as on SQL.** It would build `authorId_1` beside `authorId_1_createdAt_-1`, which serves the same lookups.
- **Limit a variant's relation index to the variant.** See "A relation on a variant".
- **Add the index whatever the collection's control policy.** `db verify` would report an index that nobody wrote and that Prisma will not create.
