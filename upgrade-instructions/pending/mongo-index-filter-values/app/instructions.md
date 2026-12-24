---
changes:
  - id: mongo-index-filter-values
    summary: |
      The filter of a MongoDB index can hold a date, an ObjectId, a 64-bit integer and other BSON values. 8.0.1 accepted `{ "$oid": "…" }` or `{ "$date": "…" }` in a filter and sent it to MongoDB as an ordinary object, so the index held the wrong documents: none for most filters, so that a unique one refused nothing. It also accepted the schema's name of a field that is stored under another, and an object that the contract stores with its keys in another order; both gave an index over the wrong documents; and in a Prisma schema a number that was then rounded, such as `9007199254740993`, which `contract emit` now refuses. Emit the contract again and migrate to replace such an index. For a unique index, look for repeated values first.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '\bfilter\s*:\s*["''`]\{'
        - '\bpartialFilterExpression\s*:'
---

## `mongo-index-filter-values`

The steps below apply when an index in a MongoDB contract has a filter (`filter:` in a Prisma schema, `partialFilterExpression` in TypeScript) that holds an object with one of these keys: `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey`, `$uuid`, or, in a Prisma schema, a number that a JavaScript number can round: a whole number beyond 9007199254740992, or any with more than 15 digits. A match in a `migration.ts` or in a query does not count. If no index has such a filter, only the next two sections can apply.

`8.0.1` (`8.0.1-ea.0` for the MongoDB packages) created that index to compare with an ordinary object that has the key `$oid` or `$date`. That condition matched no document, so for most filters the index held none: it made no query faster, and a unique one refused no repeated value. A rounded number moved the limit of the index a little. This release sends the value the filter names.

`prisma db schema --json` prints a filter in the form of the contract now: a date is `{ "$date": "…" }`, where it was plain text, and the ordinary object of an index that 8.0.1 made is `{ "$literal": { "$oid": "…" } }`. Change a script that reads it.

### A filter that uses the schema's name of a field

This applies to every index with a filter. A filter takes the names documents store fields under. `8.0.1` accepted the schema's name too, such as `authorId` for `authorId ObjectId @map("author_id")`, and then the index held the wrong documents. For most filters it held none. For a comparison with `null` it held every document, because MongoDB takes a missing field for `null`: with `deletedAt DateTime? @map("deleted_at")` and `@@unique([email], filter: "{\"deletedAt\": null}")`, the index refused an email that a deleted user had. `prisma contract emit` now refuses that name and gives the stored one. Write it, then follow steps 2 and 3 below: the filter has changed, so the index is replaced. An index that held every document covers fewer after that, only the users who are not deleted in this example, so tell the user that more values are then allowed.

### A filter that compares a field with a whole object

MongoDB compares an embedded document with its fields in order, and `contract.json` stores the keys of an object sorted. So for `filter: "{\"addr\": {\"street\": \"Elm St\", \"city\": \"Bonn\"}}"` 8.0.1 created an index that looked for `city` before `street` and held none of the documents that store `street` first. `prisma contract emit` now refuses such an object and names the paths to compare instead, here `"addr.street"` and `"addr.city"`. Write them, then follow steps 2 and 3.

### 1. Emit the contract

Run `prisma contract emit`. If it stops with `PSL_INVALID_INDEX` or `CONTRACT.INDEX_INVALID`, the filter spells a value in another way than Prisma writes it, such as `{ "$date": 1577836800000 }`, or, in a Prisma schema, holds a number that would be rounded, such as `9007199254740993`. The error gives the right spelling. Copy it into the filter and emit again.

### 2. Look for repeated values, if the index is unique

The new index refuses values that the old one let through. The migration drops the old index before it creates the new one, and if a value is repeated the create fails. So look first, on every database that holds data. For `@@unique([email, orgId], filter: …)` on the collection `users`, run in `mongosh`:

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
- **A list field:** the index holds each element of the list, and an empty list as a value of its own. For a list `tags`, put these two stages after the first `$match`: `{ $set: { tags: { $cond: [{ $eq: ['$tags', []] }, ['(empty list)'], '$tags'] } } }, { $unwind: { path: '$tags', preserveNullAndEmptyArrays: true } }`.
- **A collation:** when the index or its collection has one, pass it as the second argument, for example `aggregate([…], { collation: { locale: 'en', strength: 2 } })`. Otherwise the query misses values that differ only in what the collation ignores, such as upper and lower case.

If the query returns documents, show them to the user and agree on which to keep before you change any data. `ids` has the documents that share a value.

### 3. Replace the index

- **With migrations:** run `prisma migration plan`. The plan drops the index and creates it again, and `migration.ts` shows the value as `new ObjectId('…')` or `new Date('…')`. Apply it with `prisma db migrate`.
- **With `prisma db update` only:** run it. It does the same.

Then run `prisma db verify`. It reported the old index as different and now passes.

A migration that `8.0.1` wrote still creates the old index on a new database, and the new migration replaces it there too. Leave the old migration as it is.
