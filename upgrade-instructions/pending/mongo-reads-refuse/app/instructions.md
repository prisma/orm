---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read returns a value of the field's type, or it fails with `RUNTIME.DECODE_FAILED` and names the collection, the field, and the document if the read fetched its `_id`. Before, a document that didn't fit the contract read as `undefined`, `null` or a value of another type. One such document fails the whole query, so find them before you deploy. A few reads aren't checked yet, such as those of embedded models.
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
---

## `mongo-reads-refuse`

MongoDB doesn't enforce the contract, so a stored document can lack a required value, or hold a value of another type. A read now fails on such a document. An optional field without a value still reads as `null`, and an `int`, a `long` and a `double` are still read for each other if the value is the same. A few reads aren't checked yet, such as one of a variant's fields through its base ([the full list](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#not-reached-yet)).

### 1. Find the documents

After you have installed this release, and before you deploy it, read each document once through the client of the application. Save this beside the application's code, import its own `db`, and run it as you run the application's other scripts. Write one `check` for each model that `db.orm` reads. A model with variants needs one for itself, which finds a missing discriminator, and one for each variant.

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
      console.log(collection, _id, error.message);
    }
  }
  console.log(`${collection}: a read refuses ${refused} of ${documents} documents`);
}

await check('users', (byId) => db.orm.users.where(byId).all());
await check('posts', (byId) => db.orm.posts.where(byId).all());
await check('posts', (byId) => db.orm.posts.variant('article').where(byId).all());
await check('posts', (byId) => db.orm.posts.variant('tutorial').where(byId).all());

await db.close();
```

- **It only reads, but it reads every document,** with one query for each. For production, use a copy, or a secondary with `readPreference=secondary` in the URL, and ask the user before you run it there.
- **Read whole documents,** without `select`, because a field that it leaves out isn't checked. Each line names the collection and the `_id` of the document that was read, also where the error can't show it.
- **If it reads 0 documents,** the URL names another database than the application uses, or the collection has another name.
- **It prints the first problem of each document.** So run it again after a repair.

It doesn't show what a read accepts: a missing list that reads as `[]`, see [With a Prisma 6 schema](#with-a-prisma-6-schema), and a discriminator value that no variant declares.

**"Refuses 0" doesn't mean that all data fits,** because some of it isn't checked yet: embedded models, a composite type inside itself below the first level, and the length of a `Vector`. Look at these with `db.raw` if the application relies on them. These reads also include no relation, so they don't find a required relation whose document is gone. An include of it fails, and `mongo-required-relation-refuses` finds these documents.

### 2. Repair them

**First make sure that a document is damaged.** If several models share a collection without a discriminator, each document of one is refused as one of the others. Don't change these. Read each model with a filter that only its own documents match, such as `.where(MongoExistsExpr.exists('company'))`, with `MongoExistsExpr` from `@prisma/orm-mongo/query-ast/execution`.

Then show the user what is stored, and let them choose: write another value, or change the contract, for example to an optional field. Don't make up a value. These rules keep a repair from losing data:

- **Copy the documents first,** with the filter that you will repair them by, such as `{ _id: { $in: [ObjectId('…')] } }`. Copy them in the database, because JSON and the driver can change the BSON types. From the copy until the repair is done, nothing else may write to these documents, because such a write can be lost. The second command puts a document back as it was. If it has got a new `_id`, delete the new document first. Drop the copy when the user has confirmed the repair, because it can hold personal data.

  ```js
  db.users.aggregate([
    { $match: <filter> },
    { $merge: { into: { db: 'shop_before_repair', coll: 'users' }, whenMatched: 'keepExisting' } },
  ])

  db.getSiblingDB('shop_before_repair').users.aggregate(
    [{ $match: <filter> }, { $merge: { into: { db: 'shop', coll: 'users' }, whenMatched: 'replace' } }],
    { bypassDocumentValidation: true },
  )
  ```

- **Write with `updateAndCount`,** which returns no document, or with an update of the MongoDB driver. Of an embedded document, set only the path, as in `updateAndCount((u) => [u('home.city').set('Rome')])`. An object replaces the whole embedded document.
- **If the collection has a validator, repair all fields of a document in one update,** or MongoDB refuses it with error 121, whose `errInfo` lists what doesn't fit. A key that the contract doesn't name causes this error, too. Ask the user whether to add it to the contract or to remove it.
- **For many documents, filter on the stored type,** such as `{ age: { $type: 'string' } }`, and compare the number that the filter finds with the number that was refused.
- **To write missing lists, filter for the list and for the document that directly holds it.** `{ tags: null }` alone also matches a list that holds a `null`, and would empty it. Without the filter for `address`, the second command would give an address to each document that has none. Each list on the way, such as `homes`, needs an array filter of its own. Write the outer lists first. For a list that only one variant declares, add the discriminator to the filter.

  ```js
  const missing = { $eq: null, $not: { $type: 'array' } };
  db.users.updateMany({ tags: missing }, { $set: { tags: [] } });
  db.users.updateMany(
    { address: { $type: 'object' }, 'address.tags': missing },
    { $set: { 'address.tags': [] } },
  );
  db.users.updateMany(
    { homes: { $elemMatch: { tags: missing } } },
    { $set: { 'homes.$[home].tags': [] } },
    { arrayFilters: [{ home: { $type: 'object' }, 'home.tags': missing }] },
  );
  ```

- **Before you write a conversion, show the user what it makes of each stored value.** `$convert` changes values without an error: the text `'false'` becomes `true`, a number of seconds becomes a date in 1970, and a number can lose its fraction or its last digits. The first command lists each value with its result. `mongosh` shows 20 rows at a time, so type `it` until the user has seen all of them. With the field itself as `onError`, a value that can't be converted stays.

  ```js
  const converted = { $convert: { input: '$age', to: 'int', onError: '$age' } };
  db.users.aggregate([
    { $match: <filter> },
    { $group: { _id: { stored: '$age', converted }, documents: { $sum: 1 } } },
  ]);
  ```

  Only when the user agrees:

  ```js
  db.users.updateMany(<filter>, [{ $set: { age: converted } }]);
  ```

- **MongoDB can't change an `_id`,** so a repair is a new document in place of the old one. Ask the user first, because other collections can refer to the old id. After the copy above, prepare the new document in the other database, which has no validator, and repair its other fields there. Only then delete the old one, because a unique index can refuse the two together:

  ```js
  const newId = ObjectId('…');
  const prepared = db.getSiblingDB('shop_before_repair').users_new_id;
  db.users.aggregate([
    { $match: { _id: '…' } },
    { $set: { _id: newId } },
    { $merge: { into: { db: 'shop_before_repair', coll: 'users_new_id' } } },
  ]);
  db.users.countDocuments({ _id: newId }); // must be 0
  db.users.deleteOne({ _id: '…' });
  prepared.aggregate([
    { $match: { _id: newId } },
    { $merge: { into: { db: 'shop', coll: 'users' }, whenMatched: 'fail' } },
  ]);
  ```

  If the last command is refused, the document is still in `users_new_id`: repair it there, and run that command again.

### 3. Check the code

- **Code that expects `undefined` in a required field,** such as `row.tags ?? []`, is never reached now. If old documents lack the field, repair them, or make the field optional.
- **After a write, `error.details.write` can be `'applied'`.** The write is stored, and only the document that it returns couldn't be read. Don't repeat the write. **After `deleteFirst`, and `findOneAndDelete` of the pipeline builder, the document is deleted, and the error doesn't hold its contents.** If the application needs them, read the document before you delete it, or give `deleteFirst` a `select` with only the fields that it needs, because the others aren't decoded then. `deleteAll` reads first, and deletes nothing if that fails.
- **Code that reads the stored value out of an error** finds it no longer. `error.details.wirePreview` holds its type and size, as in `string of 9 characters`, and the messages of the codecs name the type. Only `error.cause` can still hold the value, if the codec of an extension or of the application threw an error that isn't structured, so check it before you log it. Find the document by `error.details.collection` and `documentId`. An `_id` that can't be decoded isn't shown, and then `error.nextActions` say how to find the document, unless it was deleted. What to do stands in `error.nextActions`.
- **A pipeline that writes to a key inside a list,** as in `addFields((f) => ({ 'homes.label': f.name }))`, now fails on a document where that list is missing or `null`, because MongoDB creates one document in its place. Filter out these documents before the stage, with `.match(MongoFieldFilter.neq('homes', null))`. `exists()` isn't enough, because it keeps a stored `null`.
- **A new required field** has to be written into the existing documents before you deploy the contract that has it. **A new enum member** has to be deployed everywhere before its value is written, and once it is written, going back to a version of the application without the member makes reads of those documents fail.
- **Create a variant through `variant(...)`,** as in `db.orm.posts.variant('article').create({ … })`. A `create` on the base model doesn't ask for the fields of the variant, and a read through `variant('article')` then fails.

### With a Prisma 6 schema

**A list that Prisma 6 left out reads as `[]`,** as in Prisma 6. Inside a composite value, Prisma 6.19.3 returns `null` for it, and Prisma 8 returns `[]`, so change code that checks such a list for `null`. The list isn't stored, so `where({ tags: [] })` doesn't find the document. With a Prisma 8 schema, a read fails on a document that lacks a required list. So before you move to one, write the missing lists, with the commands under [Repair them](#2-repair-them), or make them optional.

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
