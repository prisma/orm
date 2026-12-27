---
changes:
  - id: mongo-index-filter-values
    summary: |
      The filter of a MongoDB index can hold a date, an ObjectId, a 64-bit integer and other BSON values. 8.0.1 accepted `{ "$oid": "…" }` or `{ "$date": "…" }` in a filter and sent it to MongoDB as an ordinary object, so the index held the wrong documents: none for most filters, so that a unique one refused nothing. In a TypeScript contract it stored a `new Date(…)` in a filter as text, with the same effect, and a `Buffer`, a `Uint8Array`, `NaN`, `Infinity` or `undefined` as something else too. It also accepted the schema's name of a field that is stored under another, and an object that the contract stores with its keys in another order; both gave an index over the wrong documents; and in a Prisma schema a number that was then rounded, such as `9007199254740993`, which `contract emit` now refuses. It refuses two indexes with different names too when their filters differ only in the type of a number. Look for such filters in the contract source, because `db verify` does not show them, and for new migrations of the project's extensions that replace such an index. Emit the contract again and migrate to replace the indexes. Before that, look for repeated values under every unique one: if one create fails, the other replaced indexes are missing too.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '\bfilter\s*:\s*["''`]\{'
        - '\bpartialFilterExpression\b'
---

## `mongo-index-filter-values`

The steps below apply when an index in a MongoDB contract has a filter (`filter:` in a Prisma schema, `partialFilterExpression` in TypeScript) that holds one of these:

- **An object with one of these keys:** `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey`, `$uuid`.
- **In a TypeScript or JavaScript contract, a `Date`, a `Buffer` or another `Uint8Array`, `NaN`, `Infinity` or `undefined`,** also when it comes from a variable or a function. The types of 8.0.1 refuse most of these, but `prisma contract emit` does not check types, so a filter with a cast, or one in JavaScript, got through. An `ObjectId`, `Long`, `Decimal128` or another class of the `mongodb` package does not count: 8.0.1 stopped at it, so no database has such an index.
- **In a Prisma schema, a number that a JavaScript number can round:** a whole number beyond 9007199254740992, or any with more than 15 digits.

A match in `contract.json`, in `migrations/app` or in a query does not count: look at the contract source.

**An extension of the project can have such an index too,** also when the application has none. Its new version then brings a migration that replaces the index, and `prisma contract emit` writes that to `migrations/<extension>/`. So after step 1, look in the new folders there for an `ops.json` that has a `dropIndex` and a `createIndex` for the same index. Include each unique one in step 2, with the keys and the filter of its `createIndex`. Both `prisma db migrate` and `prisma db update` run the migrations of extensions, before they change the application's collections.

If neither the application nor an extension has such an index, only the three sections about other filters below can apply.

Read the filters in the contract source to find out whether the project is affected. `prisma db verify` does not tell you: before you emit the contract again it does not report a wrong filter, and after that it only says that the database is signed with a different contract. When it fails for another reason, it suggests `prisma db update`. Do not run that before you have followed the steps in the order below.

`8.0.1` (`8.0.1-ea.0` for the MongoDB packages) created that index to compare with an ordinary object that has the key `$oid` or `$date`. That condition matched no document, so for most filters the index held none: it made no query faster, and a unique one refused no repeated value. A rounded number moved the limit of the index a little. This release sends the value the filter names.

In a TypeScript contract, 8.0.1 stored these values as something else, and created the index with that:

| In the filter | What 8.0.1 stored | What the index held |
| --- | --- | --- |
| `new Date('2026-01-01')` | The text `"2026-01-01T00:00:00.000Z"` | For most filters no document, because a date never matches text |
| A `Buffer` | `{ "type": "Buffer", "data": [97, 98] }` | For most filters no document |
| Another `Uint8Array` | `{ "0": 1, "1": 2 }` | For most filters no document |
| `NaN`, `Infinity` | `null` | For `$eq`, `$gte` and `$lte`, the documents where the field is `null` or missing |
| `undefined` | Nothing: the key is gone | For `{ email: undefined }`, which became `{}`, every document |

Leave the first four as they are in the contract: this release stores them with their type, and its types accept them without a cast. `prisma contract emit` now refuses `undefined`: write the value, or leave the condition out.

`prisma db schema --json` prints a filter in the form of the contract now: a date is `{ "$date": "…" }`, where it was plain text, and the ordinary object of an index that 8.0.1 made is `{ "$literal": { "$oid": "…" } }`. Change a script that reads it.

### The order of the steps, with the other notes of this upgrade

One `prisma db update` or `prisma db migrate` replaces every index that differs from the contract, whichever note of this upgrade describes it: `mongo-index-filter-values`, `mongo-default-collation` or `mongo-document-shapes`. It drops them all before it creates the first. It stops at the first create that fails. So finish the checks of every note before you run either command, on any database that holds data. The other two notes have a step that runs one of them too: leave that step out, and run the command once, at the end.

Before all of this, do the check that `mongo-missing-indexes` in this upgrade describes, on every database. It needs the contract that 8.0.1 emitted, so it comes before step 1. If a `prisma db migrate` of 8.0.1 has stopped on a database and none has finished there since, `mongo-recorded-migrations` comes first there, up to and including the `prisma db migrate` at the end of its step 8. But if that step makes you emit the contract or plan a migration, do steps 1 to 4 below, and plan the migration, before that `prisma db migrate`. It then replaces the indexes too, and is the run at the end.

1. Correct the schema and emit the contract: step 1 below.
2. Run the command under "Find the indexes" in `mongo-default-collation` on every database. It only reads. If that section applies to an index, let the owner of the application decide now which collation the index will have. Do not change it yet.
3. Look for repeated values under every unique index that will be replaced: step 2 below. That is each one whose filter changes, and each one that gets another collation.
4. Settle the indexes by collation, as `mongo-default-collation` describes: name `simple` in the schema and emit the contract again, or replace the index by hand.
5. Replace the indexes: step 3 below. With migrations, the one `prisma migration plan` that `mongo-document-shapes` asks for contains all these changes.

### A filter that uses the schema's name of a field

This applies to every index with a filter. A filter takes the names documents store fields under. `8.0.1` accepted the schema's name too, such as `authorId` for `authorId ObjectId @map("author_id")`, and then the index held the wrong documents. For most filters it held none. For a comparison with `null` it held every document, because MongoDB takes a missing field for `null`: with `deletedAt DateTime? @map("deleted_at")` and `@@unique([email], filter: "{\"deletedAt\": null}")`, the index refused an email that a deleted user had. `prisma contract emit` now refuses that name and gives the stored one. Write it, then follow steps 2 and 3 below: the filter has changed, so the index is replaced. An index that held every document covers fewer after that, only the users who are not deleted in this example, so tell the user that more values are then allowed.

### A filter that compares a field with a whole object

MongoDB compares an embedded document with its fields in order, and `contract.json` stores the keys of an object sorted. So for `filter: "{\"addr\": {\"street\": \"Elm St\", \"city\": \"Bonn\"}}"` 8.0.1 created an index that looked for `city` before `street` and held none of the documents that store `street` first. `prisma contract emit` now refuses such an object and names the paths to compare instead, here `"addr.street"` and `"addr.city"`. Write them, then follow steps 2 and 3.

### Two indexes whose filters differ only in the type of a number

MongoDB compares the numbers in a filter by value, whatever their type. So two indexes on the same keys whose filters have `5` and `{ "$numberLong": "5" }` are one index for it, and it refuses the second. `8.0.1` could create both only because it sent the second value as an ordinary object. `prisma contract emit` now refuses the two when they have different names, with `PSL_INVALID_INDEX` in a Prisma schema and `CONTRACT.NAME_DUPLICATE` in TypeScript. Remove the one whose filter has the object: the other holds the right documents already. Then follow steps 2 and 3, which drop it.

### 1. Emit the contract

Run `prisma contract emit`. If it stops with `PSL_INVALID_INDEX` or `CONTRACT.INDEX_INVALID`, the filter spells a value in another way than Prisma writes it, such as `{ "$date": 1577836800000 }`, or, in a Prisma schema, holds a number that would be rounded, such as `9007199254740993`. The error gives the right spelling. Copy it into the filter and emit again. The same codes, and `CONTRACT.NAME_DUPLICATE`, also come from the three cases above and from `mongo-default-collation`: the message says which it is.

### 2. Look for repeated values under every unique index

The new index refuses values that the old one let through, and a repeated value makes its create fail. The command first drops all the indexes it replaces, in every collection, and then creates them one after the other. So when one create fails, the indexes after it are missing too, also one that worked before, and nothing refuses a repeated value there until the command has succeeded.

So check every unique index that this upgrade replaces before you replace any of them, on every database that holds data: each one whose filter changes, and each one that `mongo-default-collation` gives another collation. For `@@unique([email, orgId], filter: …)` on the collection `users`, run in `mongosh`:

```js
db.users.aggregate(
  [
    { $match: { createdBy: { $gte: ObjectId('000000000000000000000000') } } },
    {
      $group: {
        _id: { email: { $ifNull: ['$email', null] }, orgId: { $ifNull: ['$orgId', null] } },
        ids: { $push: '$_id' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ],
  { allowDiskUse: true },
);
```

- **`$match`:** take the filter from the index's `partialFilterExpression` in the `contract.json` you emitted in step 1, not from the schema. For an index of a variant it also holds the variant's condition, such as `"type": "bug"`, and without that the query reports documents that do not repeat each other. In `mongosh`, write its values as `ObjectId('…')`, `ISODate('…')`, `Long('…')` and `NumberDecimal('…')`. Keep this stage first, also with the stages for lists below. Leave it out for an index without a filter.
- **`$group`:** list every field of the index, by its stored name, each in `$ifNull`. Documents without the field count as holding `null`, so two of them repeat a value. For a nested field such as `address.email`, group `'$address.email'` under a name without a dot.
- **A sparse index** leaves out the documents without the field: put `{ $match: { email: { $exists: true } } }` first, or, for several fields, a `$match` for documents that have at least one of them.
- **A collation:** when the index or its collection has one, put the collation that the new index will have beside `allowDiskUse`, for example `{ collation: { locale: 'en', strength: 2 }, allowDiskUse: true }`. That is the one the index names, or else its collection's default. Pass `{ locale: 'simple' }` too when the index names that: without it, the query uses the collection's default, and reports `A@x.com` and `a@x.com` as repeated although the index accepts both. With the wrong collation the query can also miss values that the index refuses.

If a field holds lists, a unique index refuses two documents whose lists share one element. So put these two stages before `$group`, here for a list `tags`. The first keeps an empty list apart from a missing field, and counts an element once that a document repeats, as the index does:

```js
{
  $set: {
    tags: {
      $switch: {
        branches: [
          { case: { $eq: ['$tags', []] }, then: [[]] },
          { case: { $isArray: '$tags' }, then: { $setUnion: ['$tags'] } },
        ],
        default: '$tags',
      },
    },
  },
},
{ $unwind: { path: '$tags', preserveNullAndEmptyArrays: true } },
```

For a field inside a list of objects, such as `items.sku`, put these two stages before `$group` instead, and group `'$sku'`:

```js
{
  $set: {
    sku: {
      $cond: [
        { $and: [{ $isArray: '$items' }, { $ne: ['$items', []] }] },
        { $setUnion: [{ $map: { input: '$items', in: { $ifNull: ['$$this.sku', null] } } }] },
        '$items.sku',
      ],
    },
  },
},
{ $unwind: { path: '$sku', preserveNullAndEmptyArrays: true } },
```

For an index on several fields of these objects, such as `items.sku` and `items.size`, unwind the list itself once, with `{ $unwind: { path: '$items', preserveNullAndEmptyArrays: true } }` as the only stage between the first `$match` and `$group`, and group `'$items.sku'` and `'$items.size'` together, each with `$ifNull`. Only a group whose `ids` hold more than one different `_id` is then a repeat.

If the query returns documents, show them to the user and agree on which to keep before you change any data. `ids` has the documents that share a value.

### 3. Replace the indexes

Between the drop and the create, a unique index refuses nothing. If the application relies on one, ask the user to stop the writes to its collection until the command has succeeded.

**In a collection whose control policy is not `managed`,** neither command replaces the index, and both can then stop with `MIGRATION.SCHEMA_VERIFY_FAILED`. So first replace it by hand in `mongosh`, on every database, after step 2: drop it, and create it with the name, keys, filter and other options that it has in `contract.json`. Write the filter's values as in step 2, such as `ObjectId('…')`: with the `{ "$oid": "…" }` of `contract.json` MongoDB would create the wrong index again.

- **With migrations:** run `prisma migration plan`. The plan drops each such index and creates it again, and `migration.ts` shows the value as `new ObjectId('…')` or `new Date('…')`. Apply it with `prisma db migrate`. If a run has stopped on the database and none has finished since, read "When the command has stopped" first.
- **With `prisma db update` only:** run it. It does the same. If it refuses with `Cannot change collection option 'collation'`, because the contract does not set the default collation that the collection has in the database, it has changed nothing, in any collection. Then replace every index that these notes name by hand, after step 2 and with the filter's values written in the same way, and run `prisma db sign`, which records the contract only when the database matches it.

If the command stops, read "When the command has stopped" before you run it again.

Then run `prisma db verify`, which now passes. To see which indexes differ before you replace them, run `prisma db verify --schema-only` after step 1: it lists each one as missing and as extra, under the same name.

### When the command has stopped

If a create fails, the error names the index and the repeated value, and the indexes after it are missing. Correct the documents as in step 2.

**`prisma db update`:** run it again until it succeeds. It compares the application's collections with the database and creates only what is missing. For an extension it runs the extension's migrations instead. So if the message says that the apply stopped in the contract space of an extension, follow the text for `prisma db migrate` below, and run `prisma db update` where that says `prisma db migrate`.

**`prisma db migrate`:** do not simply run it again. The migration that stopped is not recorded, so the next run starts it from its first operation. Operations whose check shows they already ran are skipped. But a `dropCollection` whose name the migration uses again, and a data transform without a `check`, run a second time and can delete or change data. If the migration has one of these, stop the application, make a backup, and do what steps 2 and 8 of `mongo-recorded-migrations` in this upgrade say about them, before you drop an index by hand and before you run `prisma db migrate` again. Only a new version of an extension can change its migration: if one of an extension needs a `check`, stop and ask the user.

Then deal with the indexes that the failed run had already replaced, all of them before the next run:

1. Keep the writes to these collections stopped.
2. In the `migration.ts` of the migration that stopped, or in its `ops.json` if it belongs to an extension, find each index that it both drops and creates again. Compare its `createIndex` call with what `db.users.getIndexes()` prints in `mongosh`. An index whose call names no collation shows its collection's default there, which is no difference. An index whose call names `simple` shows no collation there, which is no difference either.
3. Drop each of them whose keys, filter and other options are all the new ones, for example with `db.users.dropIndex('email_1')`. Do not drop another index.
4. Run `prisma db migrate` again at once. It creates these indexes and the missing ones.

Without this, the run stops with `MIGRATION.PRECHECK_FAILED` for `index.….drop(…)` at such an index, at one after the other, and creates nothing before the last of them is gone. The error speaks of drift, but the database only has the new index already. (Only an index whose old filter held an object with a key such as `$oid`, and in which nothing else changed, does not stop it.)

`mongo-default-collation` describes one more case, which stops the first run already: a `simple` index in a collection with a default collation. The run has then dropped other indexes, which are missing until it succeeds. The warning above about the next run holds there too. Then drop the `simple` index and run `prisma db migrate` again at once.

When the command has succeeded, run `prisma db verify`.

### Migrations that 8.0.1 wrote

A migration that `8.0.1` wrote still creates the old index on a new database, and the new migration replaces it there too. In a collection that is not `managed` it does not: replace the index by hand there too, as step 3 says. Leave the old migration as it is, and do not run its `migration.ts` again. This release refuses that file when its filter holds an object such as `{ $date: '…' }`, with advice such as "write new Date(…) instead", which is meant for a new migration. Following it gives the migration another hash, and `prisma migration status` then no longer shows it as applied on the databases that have run it.

If a `prisma db migrate` has stopped in such a migration, and step 8 of `mongo-recorded-migrations` says that one of its data transforms needs a `check`, stop and ask the user. The check needs a new run of `migration.ts`, which this release refuses. With the filter written as the error says, the migration would create another index than the contract it ends at describes.
