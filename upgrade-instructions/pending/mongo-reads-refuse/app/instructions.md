---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read returns a value its field's type holds, or it fails with `RUNTIME.DECODE_FAILED` and names the document and the field. Before, a document that did not fit the contract read as `undefined`, `null` or a value of another type. One such document fails the whole query, so find them with the script before you deploy.
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
---

## `mongo-reads-refuse`

MongoDB does not enforce the contract, so a stored document can lack a required field, or hold a value of another type. A read now fails on such a document, where it returned `undefined`, `null` or the stored value under a type that says otherwise. An optional field that is missing still reads as `null`.

### 1. Find the documents

From the root of the application, run the script `references/scripts/find-unreadable-documents.ts` of the `prisma-8` skill with the emitted contract and a database URL that names the database. It only reads. Do it for every database the application uses, before you deploy.

```bash
node <skill>/references/scripts/find-unreadable-documents.ts <path to contract.json> 'mongodb://…/<database>'
```

If the application passes `extensions` to its client, add `--extensions <module>`, a module whose default export, or whose export `extensions`, is the same array. Node loads it as it is, without a bundler. A contract with `Temporal` fields needs nothing: the script uses the `temporal-polyfill` that `@prisma/orm-mongo` requires.

It passes every document through the installed `@prisma/orm-mongo`, and prints for each field how many documents a read refuses, why, and the first ids:

```text
users: age (collection users): value-refused in 12 documents
  _id: 65f0…a1, 65f0…a2, …
  first: Failed to decode field age of the document with _id 65f0…a1 in collection 'users' with codec 'mongo/int32@1': …
```

It reports the first problem in each field of a document, so run it again after you have repaired some. It also counts the documents that lack a list a read fills with `[]`; those are not refused.

An include over a key stored in another type than the id it refers to finds nothing, without an error: `include('posts')` returns `[]` when the posts hold `authorId` as text and the author's id is an `ObjectId`. The script reports both ways this happens. A key that is not of the type its field declares is in the list: convert the stored keys. A relation whose two fields the contract stores as different types is listed apart, because no document is wrong: give both fields the same type, and convert the stored values to it.

### 2. Repair them

Show the user what the script found, and let them choose. For each field, either change the stored values, or change the contract to say what is stored. Use the stored names of the collection and field, and check a filter with `countDocuments` before you update with it.

| `problem` | Repair the documents | Or change the contract |
| --- | --- | --- |
| `missing-value`, `null-value` | Write a value: `db.users.updateMany({ name: null }, { $set: { name: '' } })`. `null` matches a missing field too | Make the field optional |
| `value-refused` | Convert the values, such as `db.users.updateMany({ age: { $type: 'string' } }, [{ $set: { age: { $toInt: '$age' } } }])` | Give the field the type of what is stored, or `Bson` |
| `not-a-list` | Wrap the value: `db.users.updateMany({ tags: { $exists: true, $ne: null, $not: { $type: 'array' } } }, [{ $set: { tags: ['$tags'] } }])` | |
| `not-a-document` | Unset the field when it is optional, or write a document | |
| `not-an-enum-member` | Write a member's stored value | Add the member, or give the field the type `String` when another program extends the values |

If a collection stores several models without a discriminator, the script also reports each model's documents under the other models. Nothing is wrong with those documents. Reading one of the models now fails on them, so give the models a discriminator, or store them in separate collections. Until then, add a filter to each query on a field that only its own documents have: `.where(MongoExistsExpr.exists('company'))`, importing `MongoExistsExpr` from `@prisma/orm-mongo/query-ast/execution`. Do so even where a read succeeds, because a document of the other model that happens to have every required field comes back as a row.

**A `Time` field** refuses text in another form than Prisma writes, such as `09:30` or `09:30:00`, which other programs may have stored. A write stores `09:30:00.000`, and a filter looks for that text, so it never found the other forms. Rewrite them, here for the field `opensAt` of `shops`:

```js
db.shops.updateMany({ opensAt: /^\d{2}:\d{2}(:\d{2}(\.(\d{1,2}|\d{3}0+))?)?$/ }, [
  { $set: { opensAt: { $substrCP: [{ $concat: ['$opensAt', { $cond: [
    { $eq: [{ $strLenCP: '$opensAt' }, 5] },
    ':00.000',
    { $cond: [{ $eq: [{ $strLenCP: '$opensAt' }, 8] }, '.000', '00'] },
  ] }] }, 0, 12] } } },
])
```

Your code can go on writing and filtering with `09:30`.

### 3. Check code that relied on the old behaviour

- A check such as `row.name === undefined` or `row.tags ?? []` for a required field is never reached now. If old documents lack the field, repair them or make the field optional.
- A required field you add to a collection that has documents, `temporal.CreatedAt` included, needs its backfill before the new contract is deployed. Until then every read that returns an old document fails.
- `create`, `updateFirst`, `updateAll`, `deleteFirst` and `upsert` read a document after they have written. If that read fails, `details.write` is `'applied'` and the write stays. Do not repeat it. `deleteAll` reads first, and deletes nothing when a document does not fit. `updateAndCount` and `deleteAndCount` return no document and never fail this way, so use them to repair or delete documents.
- When you add a member to an enum, deploy the contract that has it everywhere, then write the value. An instance that still runs the old contract fails on the first document that holds it.
- A middleware, and code that runs the `plan` of a prepared read itself, gets each document with its `_id` also when `select` leaves the id out. The rows of the query do not have it.

### With a Prisma 6 schema

A list that a document lacks, or that is `null`, reads as `[]`, as in Prisma 6. A list missing inside a composite value is the exception: Prisma 6.19.3 returns `null` for it, although its type says a list, and Prisma 8 returns `[]`. So change code that checks such a list for `null`, as in `row.address.tags === null`, to check for an empty list. Filling holds for collections Prisma manages. If you give a collection the control policy `tolerated`, or move it to a Prisma 8 schema under that policy, the read fails instead: run the update below first, or declare the list optional.

**A list you read is not always stored.** Prisma 6 and Prisma 8 (with your Prisma 6 schema) both read a missing list as `[]`, and neither writes it. A filter looks at what is stored, so `where({ tags: [] })` does not find a document that lacks `tags`. Write the lists into the old documents before you rely on such a filter:

```js
db.users.updateMany({ tags: null }, { $set: { tags: [] } })
```

`null` matches a missing field and a stored `null`. Both Prisma versions read these documents the same before and after, so you can do this while Prisma 6 is still running. It writes only lists of the document itself, not those inside composite values. Do it only for required lists: in an optional field, a missing value means `null`. It does not last while Prisma 6 writes, because Prisma 6 leaves out a list that your code does not set, so run it again once Prisma 6 has stopped writing. The migration to a Prisma 8 schema also writes these lists, but only on collections that Prisma manages.

Prisma 6 also fails on most documents that do not fit its schema. These it reads, and Prisma 8 refuses:

| Stored | Prisma 6 reads | What to do |
| --- | --- | --- |
| An `ObjectId` in a `String` without `@db.ObjectId` | its hex text | Convert the stored values to text: `[{ $set: { ref: { $toString: '$ref' } } }]`, for the documents where `ref` has the `$type` `objectId`. Add `@db.ObjectId` instead only when every stored value is an ObjectId, because it also changes what Prisma 6 writes |
| Text in a `String @db.ObjectId` | the text | Convert the stored values with `$toObjectId`, for the documents where the field has the `$type` `string`. Drop `@db.ObjectId` instead only when all are text, for the same reason |
| A number with a fraction in an `Int` | the number cut off | Rewrite it as `$toLong`, or for `Int @db.Int` as `$toInt`, of `{ $trunc: '$field' }` |
| A `long` outside the 32-bit range in an `Int @db.Int` | the number | Remove `@db.Int`, which makes the field a 64-bit integer |
| A BSON `timestamp` in a `DateTime` | a date | Convert the values with `$toDate` |
| `null` in a list of composite values | the list without it | Remove it: `db.shapes.updateMany({ points: { $elemMatch: { $eq: null } } }, { $pull: { points: null } })` |
| Text or a number in an optional composite field | `null` | Unset the field |
| A value in a `Json` field that is not JSON, such as a date | Extended JSON | Leave the field out with `select` until you move to a Prisma 8 schema, and declare it `Bson` there |
