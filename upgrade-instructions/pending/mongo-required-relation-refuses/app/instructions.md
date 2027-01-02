---
changes:
  - id: mongo-required-relation-refuses
    summary: |
      On MongoDB, an `include` of a required relation fails with `RUNTIME.DECODE_FAILED` if the related document is gone. Before, it read as `null`, although its type said that it was there. One such document fails the whole query, so find them before you deploy. Where the related document may be gone, declare the relation optional (`author User?`), which MongoDB now accepts also over a required key.
    detection:
      glob: "**/*.{json,ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"targetFamily"\s*:\s*"mongo")[\s\S]*"nullable"\s*:\s*false\s*,\s*"on"\s*:'
        - '(?<![\s\S])(?=[\s\S]*\borm-mongo\b)[\s\S]*\bbelongsTo\s*\('
---

## `mongo-required-relation-refuses`

MongoDB has no foreign keys, so a post can stay after its author was deleted. With `author User` in the schema, `db.orm.posts.include('author')` now fails on a page that has one such post. Reads without the include aren't affected, and neither are a relation to many, which reads as `[]`, and the side of a one-to-one relation that doesn't hold the key, which reads as `null`.

### 1. Find the references that lead nowhere

After you have installed this release, and before you deploy it, read each collection once with its required relations included. These are the to-one relations without a `?` in a Prisma schema, and in TypeScript each `belongsTo` with a required key and without `optional: true`. This only reads, but it reads every document. For production, use a copy, or a secondary with `readPreference=secondary` in the URL, and ask the user before you run it there.

```ts
import { db } from './prisma/db';

for await (const _post of db.orm.posts.include('author').all()) {
}
await db.close();
```

The read stops at the first failure. So repeat it after each repair and each change of the contract, until it completes. If a failure has no `relation` in `error.details`, it is about a field: repair it as `mongo-reads-refuse` says.

If several models share `posts` without a discriminator, read each with a filter that only its own documents match, such as `.where(MongoExistsExpr.exists('title'))`, with `MongoExistsExpr` from `@prisma/orm-mongo/query-ast/execution`.

If a read fails and `error.details` has a `relation`, list all documents for which that relation finds nothing. In this command for `mongosh`, `localField` and `foreignField` are the two fields of the relation as they are stored, and `from` is the collection of the related model. Fill in the two empty filters first, if one of these applies:

- **Several models share the collection that you read, without a discriminator.** In `thisModel`, write a filter that only the documents of this model match, such as `{ title: { $exists: true } }`. Otherwise the command also lists documents of the other models, and these aren't damaged. Don't change them.
- **The related model shares its collection with other models or variants.** In `relatedModel`, write a filter that only the documents of the related model match. For a variant, this is its discriminator as it is stored, such as `{ kind: 'person' }`. If the relation refers to the base of the variants, leave it empty. For a model without a discriminator, it is a field that only this model has, such as `{ email: { $exists: true } }`. Otherwise the command counts a document of another model or variant as found, and doesn't list the reference to it.

```js
const thisModel = {};
const relatedModel = {};
db.posts.aggregate([
  { $match: thisModel },
  {
    $lookup: {
      from: 'users',
      localField: 'authorId',
      foreignField: '_id',
      pipeline: [{ $match: relatedModel }],
      as: 'found',
    },
  },
  { $match: { found: { $size: 0 } } },
  { $project: { authorId: 1 } },
]).toArray()
```

**If it lists every document,** compare the types of the two fields. An `authorId String` never equals an `id ObjectId`. Such a relation read as `null` for every document before, and its include fails for every document now. Give the two fields the same type, in the schema and in the stored documents, or leave out the include.

### 2. Decide what such a document means

Show the user what you have found, and let them choose:

- **The related document may be gone,** because the application deletes users and keeps their posts. Declare the relation optional: `author User?` in a Prisma schema, or `optional: true` on `belongsTo`. The key `authorId` stays required, and so does its value in a `create`. Emit the contract again. The database needs no migration. The include is then typed `User | null` and reads as `null`, so the type checker shows each place that has to handle it. In a Prisma 6 schema, `author User?` changes the type in the Prisma 6 client in the same way.
- **It should not be gone.** Make sure that the document is one of this model, and not of another one that shares the collection. Then repair the reference, or delete the document that holds it, after the user has agreed. Other documents can refer to the one that you delete, such as the comments of a post, and an include of it then fails for them. So look for them first, and read their collections again, too.

After either choice, read the collection again, because another document or another relation can still be behind the first failure.

**Upgrade everything that reads the contract before you declare a relation optional over a required key.** An earlier release refuses such a contract. This concerns each application and each tool that uses the same `contract.json`, also in CI and in production.

### 3. Check the code

- **Code that deletes a user first and the posts afterwards** makes reads of these posts with their author fail in between. Delete the posts first, or declare the relation optional.
- **A check such as `if (post.author === null)`** is never reached for a required relation. Declare the relation optional, or remove the check.
- **`updateAll` with an include** writes first and reads afterwards, so it can fail after the write is stored. `error.details.write` is then `'applied'`: don't repeat the write. `deleteAll` reads first, and deletes nothing if that fails.
