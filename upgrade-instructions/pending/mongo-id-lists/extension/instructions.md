---
changes:
  - id: mongo-relation-joins
    summary: |
      `prisma contract emit` and `defineContract` refuse a MongoDB relation whose join cannot load the right documents: two fields whose values can never be equal, such as `String` and `ObjectId`; a relation to one document over a list; a list on both sides, beside another joined field, or joined to an optional field. The codes are `PSL_INVALID_RELATION_ATTRIBUTE` in a Prisma schema and `CONTRACT.RELATION_INVALID` in TypeScript. Such a relation loaded nothing, or documents that are not related, without an error.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?:\bObjectId\b|@map\("_id"\)))[\s\S]*?@relation\([^)]*\bfields\s*:'
        - '(?<![\s\S])(?=[\s\S]*\btype\.ObjectId\b)[\s\S]*?\brel\.(?:belongsTo|hasOne|hasMany)\([^)]*\bfrom\s*:'
  - id: mongo-list-relation-keys
    summary: |
      In a MongoDB Prisma schema, `fields` and `references` on a list relation were ignored. They now state a relation over a list of ids, `tags Tag[] @relation(fields: [tagIDs], references: [id])`. A list relation whose `fields` names no list, or that has only one of the two, is refused with `PSL_INVALID_RELATION_ATTRIBUTE`.
    detection:
      glob: "**/*.prisma"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?:\bObjectId\b|@map\("_id"\)))[\s\S]*?\n[ \t]*\w+[ \t]+\w+\[\][ \t][^\n]*@relation\([^)]*\b(?:fields|references)\s*:'
---

## `mongo-relation-joins`

This applies only to a MongoDB contract. Emit it: each relation concerned is reported, with both fields. A stored contract and a migration snapshot still load.

**The two types can never be equal.** Find out which type the stored values have, for example with `db.posts.aggregate([{ $group: { _id: { $type: '$authorId' } } }])` in `mongosh`.

- If the values already have the other field's type, correct the type in the contract. Nothing in the documents changes.
- If they have the type the contract declares, change it to the other field's type and convert the values in the migration: `prisma migration plan --convert Post.authorId`. Ask the user before you convert data another program also reads or writes.
- If the relation is not used, remove it and its back-reference. Both fields can stay as they are.

```prisma
// Before: refused
authorId String
author   User   @relation(fields: [authorId], references: [id]) // User.id is ObjectId

// After
authorId ObjectId
author   User     @relation(fields: [authorId], references: [id])
```

**A list of ids.** The relation must be a list (`tags Tag[]`, `rel.hasMany`), join the list alone, and refer to a required field that holds one value, usually the id.

## `mongo-list-relation-keys`

This applies only to a MongoDB schema with `fields` or `references` on a list relation field.

- When `fields` names a list of ids, the relation now loads through that list. Before, it paired with a relation field on the other model, or was refused when there was none. Check that the list holds the ids the relation should load.
- When the other model has the key, remove `fields` and `references`. The relation stays the same:

```prisma
// Before
posts Post[] @relation(fields: [id], references: [authorId])

// After
posts Post[]
```

- Keep the relation's name if it has one: `posts Post[] @relation("written")`.
