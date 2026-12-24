---
changes:
  - id: mongo-index-filter-values
    summary: |
      The filter of a MongoDB index can hold a date, an ObjectId, a 64-bit integer and other BSON values. 8.0.1 accepted `{ "$oid": "…" }` or `{ "$date": "…" }` in a filter and sent it to MongoDB as an ordinary object, so the index held no document, and a unique one refused nothing. Emit the contract again and migrate to replace such an index. For a unique index, look for repeated values first.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '(?:filter|partialFilterExpression)\s*:[\s\S]{0,400}?\$(?:oid|date|number(?:Int|Long|Double|Decimal)|binary|timestamp|regularExpression|code|symbol|minKey|maxKey|uuid)\b'
---

## `mongo-index-filter-values`

This applies when an index in a MongoDB contract has a filter (`filter:` in a Prisma schema, `partialFilterExpression` in TypeScript) that holds an object with one of these keys: `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey`, `$uuid`. A match in a `migration.ts` or in a query does not count. If no index has such a filter, there is nothing to do.

`8.0.1` (`8.0.1-ea.0` for the MongoDB packages) created that index to compare with an ordinary object that has the key `$oid` or `$date`. It holds no document, so it made no query faster, and a unique one refused no repeated value. This release sends the value the filter names.

### 1. Emit the contract

Run `prisma contract emit`. If it stops with `PSL_INVALID_INDEX` or `CONTRACT.INDEX_INVALID`, the filter spells a value in another way than Prisma writes it, such as `{ "$date": 1577836800000 }`. The error gives the right spelling. Copy it into the filter and emit again.

### 2. Look for repeated values, if the index is unique

The new index refuses values that the old one let through. The migration drops the old index before it creates the new one, and if a value is repeated the create fails. So look first, on every database that holds data. For `@@unique([email, orgId], filter: …)` on the collection `users`, run in `mongosh`, with the index's own filter and stored field names:

```js
db.users.aggregate([
  { $match: { createdBy: { $gte: ObjectId('000000000000000000000000') } } },
  { $group: { _id: { email: '$email', orgId: '$orgId' }, count: { $sum: 1 }, ids: { $push: '$_id' } } },
  { $match: { count: { $gt: 1 } } },
])
```

In `mongosh`, write `ObjectId('…')`, `ISODate('…')`, `Long('…')` and `NumberDecimal('…')` for the values in the filter. If the query returns documents, show them to the user and agree on which to keep before you change any data.

### 3. Replace the index

- **With migrations:** run `prisma migration plan`. The plan drops the index and creates it again, and `migration.ts` shows the value as `new ObjectId('…')` or `new Date('…')`. Apply it with `prisma db migrate`.
- **With `prisma db update` only:** run it. It does the same.

Then run `prisma db verify`. It reported the old index as different and now passes.

A migration that `8.0.1` wrote still creates the old index on a new database, and the new migration replaces it there too. Leave the old migration as it is.
