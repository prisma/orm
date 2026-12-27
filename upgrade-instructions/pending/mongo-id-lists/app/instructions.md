---
changes:
  - id: mongo-relation-joins
    summary: |
      `prisma contract emit` and `defineContract` refuse a MongoDB relation whose join cannot load the right documents: two fields whose values can never be equal, such as `String` and `ObjectId`; a relation to one document over a list; a list on both sides, or beside another joined field. The codes are `PSL_INVALID_RELATION_ATTRIBUTE` in a Prisma schema and `CONTRACT.RELATION_INVALID` in TypeScript. It refuses a joined field that a variant only inherits, too. In 8.0.1 most of these gave wrong results without an error: nothing, a document once per match, or documents that are not related. A list beside another field, and an inherited field, already failed with an error.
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
  - id: prisma6-mongo-relations
    summary: |
      `prisma6Schema()` reads many-to-many relations over lists of ids, and warns that Prisma 8 updates only the list you write (`PSL.PRISMA6_MONGO_ID_LISTS_NOT_SYNCED`). It leaves out a relation between a text key and an ObjectId id, which could never load anything, with the warning `PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT`. The error code `PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED` is gone; a list of ids with `@map` is refused with `PSL.PRISMA6_MONGO_MAPPED_ID_LIST_UNSUPPORTED`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
        - 'PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED'
---

## `mongo-relation-joins`

This applies only to a MongoDB contract. Emit it: a Prisma schema reports each relation concerned, with both fields. `defineContract` reports only the first, so emit again after each correction until none is left. A stored contract and a migration snapshot still load.

**The two types can never be equal.** Find out which type the stored values have, for example with `db.posts.aggregate([{ $group: { _id: { $type: '$authorId' } } }])` in `mongosh`. If the relation is not used, remove it and its back-reference, and stop here. Otherwise give both fields the same type in the contract, emit it, and tell the plan what to do with the stored values. A changed type stops `migration plan` until you do, also when the values already have the new type:

- **Text to `ObjectId`, or already an `ObjectId`:** `prisma migration plan --delete Post.authorId`. Despite its name, the statement keeps the field: the migration casts each value, and leaves one that already is an ObjectId as it is. It handles a list of ids as it is. When a value is not the text of an ObjectId, `prisma db migrate` stops and names the field.
- **Values that no cast converts:** `prisma migration plan --convert Post.authorId`. The migration then holds `placeholder('Post.authorId:update')`. Replace it with an update that decides what each value becomes. For an optional key, `[{ $set: { authorId: { $convert: { input: '$authorId', to: 'objectId', onError: null } } } }]` clears a value that is not the text of an ObjectId. Do not use that form on a list: it cannot convert the list as a whole and would replace all its ids with null. For a list, convert each element and drop those that fail: `[{ $set: { tagIDs: { $filter: { input: { $map: { input: '$tagIDs', in: { $convert: { input: '$$this', to: 'objectId', onError: null } } } }, cond: { $ne: ['$$this', null] } } } } }]`. For a required key, correct or delete those documents first. Then run the migration's `migration.ts` with `node` before `prisma db migrate`.

Ask the user before you convert data another program also reads or writes. The running application reads and writes text until it has the new contract, so plan when to deploy it.

```prisma
// Before: refused
authorId String
author   User   @relation(fields: [authorId], references: [id]) // User.id is ObjectId

// After
authorId ObjectId
author   User     @relation(fields: [authorId], references: [id])
```

**A list of ids.** The relation must be a list (`tags Tag[]`, `rel.hasMany`), join the list alone, and refer to a field that holds one value, usually the id.

**A field a variant inherits.** Repeat the field in the variant with the same type and stored name. If the base generates it, leave out `@onCreate` and `@onUpdate`. When another model refers to the inherited field, you can also point that relation at the base.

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

## `prisma6-mongo-relations`

This applies only to a project whose contract source is `prisma6Schema()`. Do not change the Prisma 6 schema for it.

- Emit the contract and type-check the project. An `include` of a relation the warning `PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT` lists no longer compiles. It returned no documents before. Replace it with the query the warning gives for it. That query loads the related documents of one document. Where the include was on a list, load them all with one `in` query, as the `prisma-8` skill shows in `references/queries-mongo.md`.
- If you removed a many-to-many relation from the Prisma 6 schema only to make `contract emit` work, you can put it back.
- Remove code that matches `PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED`.
