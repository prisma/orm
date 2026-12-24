# ADR 354 — A one-to-many relation promises a list, not a single parent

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

The contract records a relation on each model. This is an extract, without the other fields and the storage. `many` on `tagIDs` says that the field is a list, here one whose elements are never null:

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

(Every MongoDB model has the namespace `unbound`: a schema names no database, and the connection string chooses it.)

## Decision

**`1:N` promises that the model with the relation loads a list of related records. It does not promise that a related record has only one parent.** `Post.tags` is `1:N`, although a tag can be on many posts.

So a relation over a list of ids is an ordinary `1:N` relation, with nothing added to mark it. The model whose joined field has `many` holds the ids: `Post.tagIDs` above.

**The other cardinalities keep what they promise.** `N:1` and `1:1` both load one record. They differ in the other side: with `N:1`, several records can refer to the same one, and with `1:1`, at most one does. `N:M` means that the two models are linked through the rows of a third one, the join model, which the relation names in `through`.

**`Post.tags` is not `N:M`,** because it has no third model. Only SQL contracts use `N:M`. SQL has no foreign key over a list, so a link between many posts and many tags needs a join model there. In a MongoDB contract, a join model is two ordinary relations, one to each side.

This settles two statements in earlier records:

- ADR 174 said that a list of ids "doesn't fit cleanly into `reference` or `embed`" and left it undesigned. It is a reference: the related documents live in their own collection, and `on` names the joined fields.
- ADR 178 said that a relation's cardinality has "bidirectional semantics". For `1:N` that would mean that a tag has one post. It now says that `1:N` describes the relation's own side only.

## Why

If `1:N` promised one parent, a tool could offer to move a tag from one post to another, or to delete a post's tags with the post. Both would damage the other posts.

A relation is declared on one model and read from that model. Whether the other model has a relation back is its own statement, and it may have none ([ADR 319](ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)). So the list a relation loads is all it can answer for.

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

`User.posts` joins `User.id` to `Post.authorId`. `authorId` has no `many`, so a post names one user. `User.id` is stored as `_id`, which is unique in every collection. For any other referenced field, look among the collection's indexes in the contract for a unique one on that field alone. An index with a filter (`partialFilterExpression`) or with `sparse` doesn't count, because it leaves documents out. The field's own entry does not say that it is unique.

`Tag.posts` in the first example joins to `Post.tagIDs`, which has `many`. So a post can have several tags, and none of them is its one parent.

## How a schema states the join

The model with the ids states it. Its relation field has `fields` and `references`: `Post.tags`. The relation field on the other model has neither, and Prisma takes the join from `Post.tags`: `Tag.posts`. In TypeScript, both sides are `rel.hasMany` and name their fields: `rel.hasMany('Tag', { from: 'tagIDs', to: 'id' })` and `rel.hasMany('Post', { from: 'id', to: 'tagIDs' })`.

The following on `Tag` is refused, because it would be a second way to write `posts Post[]`:

```prisma
posts Post[] @relation(fields: [id], references: [tagIDs])
```

**A list on both models.** Some applications keep the ids on both sides, as every many-to-many relation in a Prisma 6 schema for MongoDB does. Then both models state a join, each over its own list:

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

Neither relation is the reverse of the other, and each loads what its own list says. Nothing in MongoDB keeps the lists equal, and neither does Prisma 8: an application that links a post and a tag writes both.

## Which joins are refused

MongoDB loads a relation with `$lookup`, which matches each element of a list. Some joins would load the wrong documents or none, or have no settled meaning. `prisma contract emit` refuses them for a Prisma schema (`PSL_INVALID_RELATION_ATTRIBUTE`), and `defineContract` for TypeScript (`CONTRACT.RELATION_INVALID`).

| Join | Example | Write instead |
| --- | --- | --- |
| To one document, over a list | `tag Tag @relation(fields: [tagIDs], references: [id])` | `tags Tag[]` |
| Back to one document, from a list | `post Post?` on `Tag` (`PSL_NON_UNIQUE_BACKRELATION`) | `posts Post[]` |
| Between two lists | `fields: [tagIDs], references: [postIDs]` | `references: [id]` |
| Over a list and another field | `fields: [orgId, tagIDs], references: [orgId, id]` | The list alone, and a check of `orgId` in your code |
| Between values that can never be equal | A text `authorId` and an ObjectId `id` | One type for both fields |
| Over a field the model only inherits | See below | The field, repeated in the variant |

**To one document, or back to one.** Several documents can match a list.

**Between two lists.** It would relate two documents that share any element, which is not a reference.

**Over a list and another field.** No relation over several fields can be included on MongoDB yet. What a list among them should mean is undecided, so it is refused until it is designed.

**Between values that can never be equal.** The relation would load nothing, and no error would say so. MongoDB compares its number types with each other, so an `Int32` key to an `Int64` id is accepted. So is a field whose stored values are not known well enough to rule a match out, such as `Bson` or `Json`.

**Over an inherited field.** A model can be a variant of a base model and share its collection ([ADR 173](ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md)). A variant has the base's fields without listing them, but a relation can only name fields its two models list themselves. Here `Article` repeats `tagIDs` from `Doc`, so that `tags` can use it:

```prisma
model Doc {
  id     ObjectId   @id @map("_id")
  kind   String
  tagIDs ObjectId[]
  @@discriminator(kind)
}

model Article {
  tagIDs ObjectId[]
  tags   Tag[]      @relation(fields: [tagIDs], references: [id])
  @@base(Doc, "article")
}
```

**Optional fields are accepted,** on either side and beside a list. A null or missing key matches nothing in an include.

**Not refused yet:** a relation to one document whose key refers to a field that isn't unique, such as `references: [name]`. Several documents can match there too.

The rules run when a contract is built. A contract stored by an earlier version can still hold a refused join, and is read as it is, so that older migrations keep working. A tool that meets one should treat the relation as unusable: say so, and don't load through it.

## Consequences

- `include` works over a list of ids with no change to the client. It returns each related document once, in no promised order, and leaves out an id whose document is gone.
- A tool must not conclude from `1:N` that a related record has one parent.

## Alternatives considered

- **Cardinality `N:M` without `through`.** It would change what `N:M` means for every database, to state something `many` on the joined field already says.
- **A marker on the relation,** such as `"keys": "list"`. It would repeat `many` and could disagree with it.
- **One relation for the pair,** when both models keep a list. The lists can disagree, so the contract would promise something the database does not hold.
- **Only a join model.** It works on MongoDB too. But a list of references is a common way to store such a relation there, and existing databases have it.
