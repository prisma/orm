# ADR 354 — A relation's cardinality says what its own side loads

**Status:** Accepted
**Date:** 2026-12-24
**Amends:** [ADR 174 — Aggregate roots and relation strategies](ADR%20174%20-%20Aggregate%20roots%20and%20relation%20strategies.md), [ADR 178 — Value objects in the contract](ADR%20178%20-%20Value%20objects%20in%20the%20contract.md)

---

## At a glance

In MongoDB, a post often keeps the ids of its tags in a list:

```prisma
model Post {
  id     ObjectId   @id @map("_id")
  tagIDs ObjectId[]
  tags   Tag[]      @relation(fields: [tagIDs], references: [id])
}

model Tag {
  id    ObjectId @id @map("_id")
  posts Post[]
}
```

```ts
await db.orm.Post.include('tags').all();  // each post with its tags
await db.orm.Tag.include('posts').all();  // each tag with the posts that list it
```

The contract records a relation on each model. This is an extract, without the other fields and the storage:

```json
{
  "Post": {
    "fields": {
      "tagIDs": {
        "type": { "kind": "scalar", "codecId": "mongo/objectId@1" },
        "nullable": false,
        "many": { "elementNullable": false }
      }
    },
    "relations": {
      "tags": {
        "to": { "namespace": "unbound", "model": "Tag" },
        "cardinality": "1:N",
        "on": { "localFields": ["tagIDs"], "targetFields": ["id"] }
      }
    }
  },
  "Tag": {
    "relations": {
      "posts": {
        "to": { "namespace": "unbound", "model": "Post" },
        "cardinality": "1:N",
        "on": { "localFields": ["id"], "targetFields": ["tagIDs"] }
      }
    }
  }
}
```

(`unbound` is the namespace of every MongoDB model, because the connection string names the database.)

## Decision

**`1:N` promises that the model with the relation loads a list of related records. It does not promise that a related record has only one parent.** `Post.tags` is `1:N`, although a tag can be on many posts.

So a relation over a list of ids is an ordinary `1:N` relation, with nothing added to mark it. The model whose joined field has `many` holds the ids: `Post.tagIDs` above.

**It is not `N:M`.** In a contract, `N:M` means that the two models are linked through the rows of a third one, the join model, and the relation names it in `through`. Here there is no third model. SQL has no foreign key over a list, so a SQL contract uses a join model and `N:M` for the same purpose.

This settles two statements in earlier records:

- ADR 174 said that a list of ids "doesn't fit cleanly into `reference` or `embed`" and left it undesigned. It is a reference: related documents live in their own collection, and `on` names the joined fields.
- ADR 178 said that a relation's cardinality has "bidirectional semantics". Read that way, `1:N` on `Post.tags` would say that a tag has one post.

## Why

If `1:N` promised one parent, a tool could offer to move a tag from one post to another, or to delete a post's tags with the post. Both would damage the other posts.

A relation is declared on one model and read from that model. Whether the other model has a relation back is its own statement, and it may have none ([ADR 319](ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)). So a relation can only promise what it loads itself.

## How a tool finds out that a record has one parent

A record has at most one parent when the field that refers to the parent holds one value, and that value identifies one parent. Take a post with one author:

```prisma
model User {
  id    ObjectId @id @map("_id")
  posts Post[]
}

model Post {
  id       ObjectId @id @map("_id")
  authorId ObjectId
  author   User     @relation(fields: [authorId], references: [id])
}
```

`User.posts` joins `User.id` to `Post.authorId`. `authorId` has no `many`, so a post names one user. `User.id` is stored as `_id`, which is unique in every collection. For any other referenced field, look for a unique index on it alone among the collection's indexes in the contract. A field entry does not say that the field is unique.

`Tag.posts` in the first example joins to `Post.tagIDs`, which has `many`. So a post can have several tags, and none of them is its one parent.

## A list on both models

Some applications keep the ids on both sides, as every Prisma 6 schema for MongoDB does:

```prisma
model Post {
  id     ObjectId   @id @map("_id")
  tagIDs ObjectId[]
  tags   Tag[]      @relation(fields: [tagIDs], references: [id])
}

model Tag {
  id      ObjectId   @id @map("_id")
  postIDs ObjectId[]
  posts   Post[]     @relation(fields: [postIDs], references: [id])
}
```

These are two relations. Each loads what its own list says. Nothing in MongoDB keeps the lists equal, and neither does Prisma 8: an application that links a post and a tag writes both.

## Which joins are refused

MongoDB loads a relation with `$lookup`, which matches each element of a list. For some joins that gives the wrong documents, or none. The contract builder refuses them in PSL (`PSL_INVALID_RELATION_ATTRIBUTE`) and in TypeScript (`CONTRACT.RELATION_INVALID`).

**A relation to one document over a list.** Several documents can match. This holds for `tag Tag @relation(fields: [tagIDs], references: [id])`, and for `post Post?` on `Tag` as the back-reference to `Post.tags`.

**A list on both ends of one join,** such as `fields: [tagIDs], references: [postIDs]`. It relates two documents that share any element, which is not a reference.

**A list beside another field:**

```prisma
tags Tag[] @relation(fields: [orgId, tagIDs], references: [orgId, id])
```

An include joins on one field, so it could not check `orgId`.

**A list and an optional field:**

```prisma
model Post {
  id       ObjectId @id @map("_id")
  tagCodes String[]
  tags     Tag[]    @relation(fields: [tagCodes], references: [code])
}

model Tag {
  id   ObjectId @id @map("_id")
  code String?
}
```

A stored post can lack `tagCodes`, for example because it was written before the field existed. `$lookup` treats a missing field as null and matches every document whose field is null or missing. Such a post would load every tag without a code. With a required `code`, it loads nothing. An optional single key, such as `authorId ObjectId?`, is allowed. A post without an author is an ordinary case, and the key nearly always refers to the id, which every document has, so a missing key finds nothing.

**Two fields whose values can never be equal,** such as a text `authorId` and an ObjectId `id`. The relation would load nothing, and no error would say so. MongoDB compares its number types with each other, so an `Int32` key to an `Int64` id is accepted. So is a field whose stored values are not known well enough to rule a match out, such as `Bson` or `Json`.

**A field a variant inherits from its base.** A stored relation joins on fields its two models declare. The variant repeats the field.

The builder checks this when a contract is built. A contract stored by an earlier version can still hold such a join, and is read as it is. A tool that reads stored contracts can meet one.

## How a schema states the join

On MongoDB, the relation field on the model with the ids has `fields` and `references`: `Post.tags`. The field on the other model has neither: `Tag.posts`. This is refused, because it would be a second way to write the back-reference `posts Post[]`:

```prisma
posts Post[] @relation(fields: [id], references: [tagIDs])
```

In TypeScript, both sides are `rel.hasMany` and name their fields: `rel.hasMany('Tag', { from: 'tagIDs', to: 'id' })` and `rel.hasMany('Post', { from: 'id', to: 'tagIDs' })`.

## Consequences

- `include` works over a list of ids with no change to the client. It returns each related document once, in no promised order, and leaves out an id whose document is gone.
- A tool must not conclude from `1:N` that a related record has one parent.

## Alternatives considered

- **Cardinality `N:M` without `through`.** It would change what `N:M` means for every database, to state something `many` on the joined field already says.
- **A marker on the relation,** such as `"keys": "list"`. It would repeat `many` and could disagree with it.
- **One relation for the pair,** when both models keep a list. The lists can disagree, so the contract would promise something the database does not hold.
- **Only a join model.** It works on MongoDB too, as two ordinary relations. But a list of references is a common way to store such a relation there, and existing databases have it.
