---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read returns a value its field's type holds, or it fails with `RUNTIME.DECODE_FAILED` and names the document and the field. Before, a document that did not fit the contract read as `undefined`, `null` or a value of another type. One such document fails the whole query, so find them with the script before you deploy.
    script: ./scripts/find-unreadable-documents/find-unreadable-documents.ts
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
---

## `mongo-reads-refuse`

MongoDB does not enforce the contract, so a stored document can lack a required field, or hold a value of another type. A read now fails on such a document, where it returned `undefined`, `null` or the stored value under a type that says otherwise. An optional field that is missing still reads as `null`.

### 1. Find the documents

Copy the script into the root of the application, and run it with the emitted contract and a database URL that names the database. It only reads. Do it for every database the application uses, before you deploy.

```bash
node find-unreadable-documents.ts <path to contract.json> 'mongodb://…/<database>'
```

It passes every document through the installed `@prisma/orm-mongo`, and prints for each field how many documents a read refuses, why, and the first ids:

```text
users: age (collection users): value-refused in 12 documents
  _id: 65f0…a1, 65f0…a2, …
  first: Failed to decode field age of the document with _id 65f0…a1 in collection 'users' with codec 'mongo/int32@1': …
```

It reports the first problem in each field of a document, so run it again after you have repaired some.

### 2. Repair them

Show the user what the script found, and let them choose. For each field, either change the stored values, or change the contract to say what is stored. Use the stored names of the collection and field, and check a filter with `countDocuments` before you update with it.

| `problem` | Repair the documents | Or change the contract |
| --- | --- | --- |
| `missing-value`, `null-value` | Write a value: `db.users.updateMany({ name: null }, { $set: { name: '' } })`. `null` matches a missing field too | Make the field optional |
| `value-refused` | Convert the values, such as `db.users.updateMany({ age: { $type: 'string' } }, [{ $set: { age: { $toInt: '$age' } } }])` | Give the field the type of what is stored, or `Bson` |
| `not-a-list` | Wrap the value: `db.users.updateMany({ tags: { $exists: true, $ne: null, $not: { $type: 'array' } } }, [{ $set: { tags: ['$tags'] } }])` | |
| `not-a-document` | Unset the field when it is optional, or write a document | |
| `not-an-enum-member` | Write a member's stored value | Add the member |

If a collection stores several models without a discriminator, the script also reports each model's documents under the other models. Nothing is wrong with those documents. Reading one of the models now fails on them, so add a filter that only that model's documents match to each of its queries, give the models a discriminator, or store them in separate collections.

### 3. Check code that relied on the old behaviour

- A check such as `row.name === undefined` or `row.tags ?? []` for a required field is never reached now. If old documents lack the field, repair them or make the field optional.
- A required field you add to a collection that has documents, `temporal.CreatedAt` included, needs its backfill before the new contract is deployed. Until then every read that returns an old document fails.
- `create`, `updateFirst`, `updateAll`, `deleteFirst` and `upsert` read a document after they have written. If that read fails, `details.writeApplied` is `true` and the write stays. Do not repeat it. `updateAndCount` and `deleteAndCount` return no document and never fail this way, so use them to repair documents.
- A middleware, and code that runs the `plan` of a prepared read itself, gets each document with its `_id` also when `select` leaves the id out. The rows of the query do not have it.

### With a Prisma 6 schema

A list that a document lacks, or that is `null`, reads as `[]`, as in Prisma 6. This holds for collections Prisma manages. If you give a collection the control policy `tolerated`, or move it to a Prisma 8 schema under that policy, the read fails instead: run the update below first, or declare the list optional.

**A list you read is not always stored.** Prisma 6 and Prisma 8 (with your Prisma 6 schema) both read a missing list as `[]`, and neither writes it. A filter looks at what is stored, so `where({ tags: [] })` does not find a document that lacks `tags`. Write the lists into the old documents before you rely on such a filter:

```js
db.users.updateMany({ tags: null }, { $set: { tags: [] } })
```

`null` matches a missing field and a stored `null`. Both Prisma versions read these documents the same before and after, so you can do this while Prisma 6 is still running. Do it only for required lists: in an optional field, a missing value means `null`. It does not last while Prisma 6 writes, because Prisma 6 leaves out a list that your code does not set, so run it again once Prisma 6 has stopped writing. The migration to a Prisma 8 schema also writes these lists, but only on collections that Prisma manages.

Prisma 6 also fails on most documents that do not fit its schema. These it reads, and Prisma 8 refuses:

| Stored | Prisma 6 reads | What to do |
| --- | --- | --- |
| An `ObjectId` in a `String` without `@db.ObjectId` | its hex text | Add `@db.ObjectId` |
| Text in a `String @db.ObjectId` | the text | Convert the values with `$toObjectId`, or drop `@db.ObjectId` when all are text |
| A number with a fraction in an `Int` | the number cut off | Rewrite it as `$toLong`, or for `Int @db.Int` as `$toInt`, of `{ $trunc: '$field' }` |
| A `long` outside the 32-bit range in an `Int @db.Int` | the number | Remove `@db.Int`, which makes the field a 64-bit integer |
| A BSON `timestamp` in a `DateTime` | a date | Convert the values with `$toDate` |
| `null` in a list of composite values | the list without it | Remove it: `db.shapes.updateMany({ points: { $elemMatch: { $eq: null } } }, { $pull: { points: null } })` |
| Text or a number in an optional composite field | `null` | Unset the field |
| A value in a `Json` field that is not JSON, such as a date | Extended JSON | Store JSON, or read the field with `db.raw` |
