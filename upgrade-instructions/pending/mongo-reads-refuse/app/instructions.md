---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read returns a value of the field's type, or it fails with `RUNTIME.DECODE_FAILED` and names the collection, the field, and the document if the read fetched its `_id`. Before, a document that didn't fit the contract read as `undefined`, `null` or a value of another type. One such document fails the whole query, so find them before you deploy.
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
---

## `mongo-reads-refuse`

MongoDB doesn't enforce the contract, so a stored document can lack a required value, or hold a value of another type. A read now fails on such a document. An optional field without a value still reads as `null`, and an `int`, a `long` and a `double` are still read for each other if the value is the same.

### 1. Find the documents

After you have installed this release, and before you deploy it, read each document once through the client of the application. Save this beside the application's code, import its own `db`, and write one `check` for each model that `db.orm` reads. A model with variants needs one for each variant.

```ts
import {
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggOperator,
  MongoExprFilter,
} from '@prisma/orm-mongo/query-ast/execution';
import { db } from './prisma/db';

const runtime = await db.runtime();

async function check(
  collection: Parameters<typeof db.raw.collection>[0],
  read: (byId: MongoExprFilter) => PromiseLike<unknown>,
) {
  const ids = db.raw.collection(collection).aggregate([{ $project: { _id: 1 } }]).build();
  let documents = 0;
  let refused = 0;
  for await (const { _id } of runtime.query(ids)) {
    documents += 1;
    const byId = MongoExprFilter.of(
      MongoAggOperator.of('$eq', [MongoAggFieldRef.of('$ROOT._id'), MongoAggLiteral.of(_id)]),
    );
    try {
      await read(byId);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'RUNTIME.DECODE_FAILED')) {
        throw error;
      }
      refused += 1;
      console.log(error.message);
    }
  }
  console.log(`${collection}: a read refuses ${refused} of ${documents} documents`);
}

await check('users', (byId) => db.orm.users.where(byId).all());
await check('posts', (byId) => db.orm.posts.variant('article').where(byId).all());
await check('posts', (byId) => db.orm.posts.variant('tutorial').where(byId).all());

await db.close();
```

- **It only reads, but it reads every document,** with one query for each. For production, use a copy, or a secondary with `readPreference=secondary` in the URL, and ask the user before you run it there.
- **Read whole documents,** without `select`: an error names no document if the `_id` wasn't read.
- **If it reads 0 documents,** the URL names another database than the application uses, or the collection has another name.
- **It prints the first problem of each document.** So run it again after a repair.

It doesn't show two things. A missing list that reads as `[]` isn't refused; see [With a Prisma 6 schema](#with-a-prisma-6-schema). And the fields of a variant are checked only when it is read through `variant(...)`.

### 2. Repair them

**First make sure that a document is damaged.** If several models share a collection without a discriminator, each document of one is refused as one of the others. Don't change these. Read each model with a filter that only its own documents match, such as `.where(MongoExistsExpr.exists('company'))`, with `MongoExistsExpr` from `@prisma/orm-mongo/query-ast/execution`.

Then show the user what is stored, and let them choose: write another value, or change the contract, for example to an optional field. Don't make up a value. These rules keep a repair from losing data:

- **Copy the documents first,** in the database, because a JSON file loses the BSON types: `db.users.aggregate([{ $match: <filter> }, { $merge: { into: { db: 'shop_before_repair', coll: 'users' }, whenMatched: 'keepExisting' } }])`. Drop the copy when the user has confirmed the repair, because it can hold personal data.
- **Write with `updateAndCount`,** which returns no document, or with an update of the MongoDB driver. Of an embedded document, set only the path, as in `updateAndCount((u) => [u('home.city').set('Rome')])`. An object replaces the whole embedded document.
- **If the collection has a validator, repair all fields of a document in one update,** or MongoDB refuses it with error 121. A key that the contract doesn't name causes this error, too. Ask the user whether to add it to the contract or to remove it.
- **For many documents, filter on the stored type,** such as `{ age: { $type: 'string' } }`, and compare the number that the filter finds with the number that was refused.
- **Don't filter with `{ tags: null }`.** It also matches a list that holds a `null`, and `$set: { tags: [] }` would empty that list. Write `{ tags: { $eq: null, $not: { $type: 'array' } } }`.
- **Convert with `$convert`, and give the field itself as `onError`:** `[{ $set: { age: { $convert: { input: '$age', to: 'int', onError: '$age' } } } }]`. A value that can't be converted then stays. `to: 'int'` cuts off a fraction without an error.
- **MongoDB can't change an `_id`.** A repair means a new document in place of the old one, and other collections can refer to the old id. Ask the user first.

### 3. Check the code

- **Code that expects `undefined` in a required field,** such as `row.tags ?? []`, is never reached now. If old documents lack the field, repair them, or make the field optional.
- **After a write, `error.details.write` can be `'applied'`.** The write is stored, and only the document that it returns couldn't be read. Don't repeat the write.
- **A new required field** has to be written into the existing documents before you deploy the contract that has it. **A new enum member** has to be deployed everywhere before its value is written.
- **Create a variant through `variant(...)`,** as in `db.orm.posts.variant('article').create({ … })`. A `create` on the base model doesn't ask for the fields of the variant, and a read through `variant('article')` then fails.

### With a Prisma 6 schema

**A list that Prisma 6 left out reads as `[]`,** as in Prisma 6. Inside a composite value, Prisma 6.19.3 returns `null` for it, and Prisma 8 returns `[]`, so change code that checks such a list for `null`. The list isn't stored, so `where({ tags: [] })` doesn't find the document. With a Prisma 8 schema, a read fails on a document that lacks a required list. So before you move to one, write the missing lists, with the filter above, or make them optional.

**Prisma 6 also fails on most documents that don't fit its schema.** These it reads, and Prisma 8 refuses:

| Stored | Prisma 6 reads | What to do |
| --- | --- | --- |
| An `ObjectId` in a `String` without `@db.ObjectId` | its hex text | Write the text. Add `@db.ObjectId` instead only if every stored value is an `ObjectId` |
| Text in a `String @db.ObjectId` | the text | Write the `ObjectId`. Drop `@db.ObjectId` instead only if every stored value is text |
| A number with a fraction in an `Int` | the number, cut off | Ask the user: write a whole number, or make the field a `Float` |
| A `long` outside the 32-bit range in an `Int @db.Int` | the number | Remove `@db.Int`, which makes the field a 64-bit integer |
| A BSON `timestamp` in a `DateTime` | a date | Write the date |
| `null` in a list of composite values | the list without it | Remove the `null` |
| Text or a number in an optional composite field | `null` | Unset the field |
| A value in a `Json` field that isn't JSON, such as a date | Extended JSON | Leave the field out with `select`, and declare it `Bson` once you have a Prisma 8 schema |
