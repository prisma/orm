# Which id MongoDB gives a document that an upsert inserts

Run with `mongosh` on 2026-12-24 against MongoDB 7.0.50, 8.3.18 and 9.0.9, one script each.

- `id-from-filter.js`: the id is copied from the filter for an equality, for `$in` with one distinct value and for `$or` with one branch, nested or inside `$and`, with an update document and with a pipeline. Not for several values or a range. `$or` with two equal branches copies it on 8.3 and 9.0, not on 7.0.
- `null-id-upserts.js`: a null `_id` is stored for `$eq`, `$in` and `$all` when null is their only value, nested or not, and for `$or` with two null branches on 8.3 and 9.0. Not for `$ne`, `$nor`, `$not`, ranges, `$exists`, `$type`, `$elemMatch`, or `$in` with null and another value.

`nested-indexes/run.js` shows what indexes on fields inside embedded documents and lists do, plain and with a filter, when a unique sparse index leaves a document out, which documents a hashed index on a list refuses, and what MongoDB does with an index on `_id` alone, in an ordinary, a time-series and a clustered collection. The output is the same on 7.0.50, 8.3.18 and 9.0.9.

`nested-indexes/shapes.js` creates one index for each combination of options, and `shapes-output.txt` has the result on the three versions. MongoDB refuses `sparse` with a filter, a unique hashed index, `expireAfterSeconds` on several fields, and a text index with a collation other than `simple`, its own or the one of its collection.
