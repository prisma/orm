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

The contract records two relations, and both have cardinality `1:N`:

```json
{
  "Post": {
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

## Decision

**`1:N` promises that this side loads a list. It does not promise that each loaded document has only one parent.** `Post.tags` is `1:N` although one tag can be on many posts.

**A relation over a list of ids is an ordinary `1:N` relation.** It has no cardinality, marker or strategy of its own. The side whose joined field is a list holds the keys. A tool that needs to know, for example to write the ids or to draw the relation, reads `many` on that field.

This applies to MongoDB. A SQL foreign key cannot be a list, so a SQL contract writes a many-to-many relation with a join model and cardinality `N:M`.

## Why

Without a stated meaning, a reader of `Post.tags` could conclude from `1:N` that a tag belongs to one post. A tool that believed it could offer to move a tag from one post to another, or delete a post's tags together with the post.

A relation in the contract is declared on one model and read from that model. Whether another model has a relation back is that model's own statement, and may be absent ([ADR 319](ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)). So a relation can only promise what it loads itself. The joined fields already say the rest: which field is a list, and whether a field is unique.

The two sides can also disagree in the data. Some applications keep a list on both models, `Post.tagIDs` and `Tag.postIDs`. Each list is then a relation of its own, and nothing in MongoDB keeps the two equal. One shared statement about the pair would claim more than the database guarantees.

## Which joins are refused

A contract that promises a list must be able to load the right one. MongoDB resolves an include with `$lookup`, which matches each element of a list. The MongoDB contract builder refuses these joins, for PSL and TypeScript alike:

| Join | Why |
| --- | --- |
| A relation to one document, with a list on either side | Several documents can match |
| A list on both sides | It relates two documents that share any element, which is not a reference |
| A list beside another joined field | An include cannot match an element together with a second field |
| A list and an optional field | `$lookup` matches a missing value to every document that lacks the other, so unrelated documents would load |
| Two fields whose values can never be equal, such as text and an ObjectId | The relation would never find anything, without an error |

The last rule holds for single keys too. MongoDB compares its number types with each other, so an `Int32` key to an `Int64` id is accepted. A codec that can store any BSON value is accepted, because some values can match.

The rules run when a contract is built. A stored contract is still read as it is, so older migration snapshots load.

## In a schema

A MongoDB list relation has `fields` and `references` when its field is a list of ids. Otherwise it has neither and pairs with the relation field on the other model that names the key. `posts Post[] @relation(fields: [id], references: [authorId])` is refused, because it would be a second way to write the back-reference `posts Post[]`. A single field `post Post?` on `Tag` is refused as well, because nothing says that only one post lists the tag.

In TypeScript both sides are `rel.hasMany`: `rel.hasMany('Tag', { from: 'tagIDs', to: 'id' })` and `rel.hasMany('Post', { from: 'id', to: 'tagIDs' })`.

## Consequences

- `include` works over a list of ids with no change to the client. It returns the related documents in no promised order, once each, and leaves out an id whose document is gone.
- Prisma 8 writes only the list the application writes. An application that keeps a list on both models updates both.
- A tool must not read "one parent" from `1:N`. It can read it from a unique single key.

## Alternatives considered

- **Cardinality `N:M`.** In the contract, `N:M` means a relation through a join table, and it requires `through`. There is none here. Allowing `N:M` without `through` would change the meaning for every target, to state something `many` on the joined field already says.
- **A marker on the relation,** such as `"keys": "list"`. It would repeat `many` and could disagree with it.
- **One relation for the pair,** when both models keep a list. The lists can disagree, so the contract would promise something the database does not hold. It would also leave a list that exists on one side only without a form.
- **Only a join collection.** It works on MongoDB too, as two ordinary relations. But a list of references is a common way to store such a relation there, and existing databases have it.
