---
changes:
  - id: mongo-index-filter-values
    summary: |
      The filter of a MongoDB index can hold a date, an ObjectId, a 64-bit integer and other BSON values. 8.0.1 accepted `{ "$oid": "…" }` or `{ "$date": "…" }` in a filter and sent it to MongoDB as an ordinary object, so the index held the wrong documents: none for most filters, so that a unique one refused nothing. It also accepted the schema's name of a field that is stored under another, and an object that the contract stores with its keys in another order; both gave an index over the wrong documents; and in a Prisma schema a number that was then rounded, such as `9007199254740993`, which `contract emit` now refuses. It refuses two indexes with different names too when their filters differ only in the type of a number. Look for such filters in the schema, because `db verify` does not show them. Emit the contract again and migrate to replace the indexes. Before that, look for repeated values under every unique one: if one create fails, the other replaced indexes are missing too.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '\bfilter\s*:\s*["''`]\{'
        - '\bpartialFilterExpression\s*:'
---

## `mongo-index-filter-values`

The steps below apply when an index in a MongoDB contract has a filter (`filter:` in a Prisma schema, `partialFilterExpression` in TypeScript) that holds an object with one of these keys: `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey`, `$uuid`, or, in a Prisma schema, a number that a JavaScript number can round: a whole number beyond 9007199254740992, or any with more than 15 digits. A match in a `migration.ts` or in a query does not count. If no index has such a filter, only the three sections about other filters below can apply.

Read the filters in the schema to find out whether the project is affected. `prisma db verify` does not tell you: before you emit the contract again it does not report a wrong filter, and after that it only says that the database is signed with a different contract. When it fails for another reason, it suggests `prisma db update`. Do not run that before you have followed the steps in the order below.

`8.0.1` (`8.0.1-ea.0` for the MongoDB packages) created that index to compare with an ordinary object that has the key `$oid` or `$date`. That condition matched no document, so for most filters the index held none: it made no query faster, and a unique one refused no repeated value. A rounded number moved the limit of the index a little. This release sends the value the filter names.

`prisma db schema --json` prints a filter in the form of the contract now: a date is `{ "$date": "…" }`, where it was plain text, and the ordinary object of an index that 8.0.1 made is `{ "$literal": { "$oid": "…" } }`. Change a script that reads it.

### The order of the steps, with the other notes of this upgrade

One `prisma db update` or `prisma db migrate` replaces every index that differs from the contract, whichever note of this upgrade describes it: `mongo-index-filter-values`, `mongo-default-collation` or `mongo-document-shapes`. It drops them all before it creates the first. So finish the checks of every note before you run either command, on any database that holds data. The other notes have a step that runs one of them too: leave that step out, and run the command once, at the end.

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
db.users.aggregate([
  { $match: { createdBy: { $gte: ObjectId('000000000000000000000000') } } },
  { $group: {
      _id: { email: { $ifNull: ['$email', null] }, orgId: { $ifNull: ['$orgId', null] } },
      ids: { $addToSet: '$_id' },
  } },
  { $match: { 'ids.1': { $exists: true } } },
])
```

- **`$match`:** take the filter from the index's `partialFilterExpression` in the `contract.json` you emitted in step 1, not from the schema. For an index of a variant it also holds the variant's condition, such as `"type": "bug"`, and without that the query reports documents that do not repeat each other. In `mongosh`, write its values as `ObjectId('…')`, `ISODate('…')`, `Long('…')` and `NumberDecimal('…')`.
- **`$group`:** list every field of the index, by its stored name, each in `$ifNull`. A unique index takes a missing field and `null` for one value.
- **A list field:** the index holds each element of the list, and an empty list as a value of its own. For a list `tags`, put these two stages after the first `$match`: `{ $set: { tags: { $cond: [{ $eq: ['$tags', []] }, [[]], '$tags'] } } }, { $unwind: { path: '$tags', preserveNullAndEmptyArrays: true } }`.
- **A collation:** when the index or its collection has one, pass the collation that the new index will have as the second argument, for example `aggregate([…], { collation: { locale: 'en', strength: 2 } })`. That is the one the index names, or else its collection's default. Pass `{ locale: 'simple' }` too when the index names that: without it, the query uses the collection's default, and reports `A@x.com` and `a@x.com` as repeated although the index accepts both. With the wrong collation the query can also miss values that the index refuses.

If the query returns documents, show them to the user and agree on which to keep before you change any data. `ids` has the documents that share a value.

### 3. Replace the indexes

Between the drop and the create, a unique index refuses nothing. If the application relies on one, ask the user to stop the writes to its collection until the command has succeeded.

- **With migrations:** run `prisma migration plan`. The plan drops each such index and creates it again, and `migration.ts` shows the value as `new ObjectId('…')` or `new Date('…')`. Apply it with `prisma db migrate`.
- **With `prisma db update` only:** run it. It does the same. If the project uses an extension with collections of its own, first read step 3 of `mongo-document-shapes`: `db update` can drop those collections.

If a create fails, the error names the index and the repeated value. Correct the documents as in step 2, and run the same command again until it succeeds: it creates the indexes that are still missing.

`prisma db migrate` can stop on that second run, with `MIGRATION.PRECHECK_FAILED` for `index.….drop(…)`, at an index that the failed run had already replaced. This happens when more was changed in the index than an object with a key such as `$oid` or `$date`: when its old filter held no such object, and only a field name, a whole object or a rounded number in it was corrected, or when its keys or another option, such as `unique`, were changed under the same name. The error speaks of drift, but the database only has the new index already. Compare that index in `db.users.getIndexes()` in `mongosh` with the `createIndex` call in the new `migration.ts`. An index whose call names no collation shows its collection's default there, which is no difference. If its keys, filter and other options are all the new ones, drop it, for example with `db.users.dropIndex('email_1')`, and run `prisma db migrate` again: it creates that index and the missing ones. `mongo-default-collation` describes one more case, which stops the first run already: a `simple` index in a collection with a default collation. The run has then dropped other indexes, which are missing until it succeeds, so drop the `simple` one and run `prisma db migrate` again at once. Do not drop an index by hand in any other case. `prisma db update` does not stop there, because it compares with the database and creates only what is missing.

Then run `prisma db verify`, which now passes. To see which indexes differ before you replace them, run `prisma db verify --schema-only` after step 1: it lists each one as missing and as extra, under the same name.

A migration that `8.0.1` wrote still creates the old index on a new database, and the new migration replaces it there too. Leave the old migration as it is, and do not run its `migration.ts` again. This release refuses that file with advice such as "write new Date(…) instead", which is meant for a new migration. Following it gives the migration another hash, and `prisma migration status` then no longer shows it as applied on the databases that have run it.
