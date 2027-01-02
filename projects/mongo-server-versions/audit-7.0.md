# Audit: what a MongoDB 7.0 server lacks that Prisma 8 offers

The decision went further than this audit: the minimum is 7.0.3 with the feature compatibility version 7.0, and the uses that 7.0 lacks and 8.0 has are no longer offered, where the audit thought a note enough.

Run on 2026-12-24 at `1641f38d5b`, against servers 7.0.50, 8.0.40 and 9.0.9 with driver 7.10.1.

## Conclusion

**7.0 can be the oldest server. Our features imply exactly 7.0, and the feature that decides it is the compound wildcard index**, such as `@@index([tenantId, wildcard(metadata)])`, which MongoDB added in 7.0. Four smaller things we offer also start at 7.0: deleting documents of a time-series collection by any field, descending wildcard keys, partial TTL indexes on a time-series collection's metaField, and the `%b` and `%B` date formats. So the minimum could not go below 7.0 without a loss either.

- **One patch release matters.** The planner's advice for moving documents into a time-series collection ends in `$out`, which can write to one only from 7.0.3. A 7.0.0 to 7.0.2 server passes a "7.0" check and lacks it.
- **Three uses we offer need more than 7.0**: `fn.getField` with a computed field name (7.2), a TTL index on a capped collection (7.1), and `fn.convert` to some types (8.1 to 9.0, so an 8.0 minimum would not give them either). On 7.0.50 each fails with a MongoDB error; none returns wrong data. A note in the documentation is enough.
- **Five stages or filters give another result on 7.0**, all in corner cases.
- No command, `$jsonSchema` keyword, or `listCollections` or `listIndexes` field that our migrations rely on is missing on 7.0.

I recommend keeping 7.0 and adding the notes below. Nothing here reopens it.

## Needs more than 7.0

"Ran" means tried on all three servers.

| What we offer | Where | First version | On 7.0 | Ran |
| --- | --- | --- | --- | --- |
| `$out` into a time-series collection | The copy the planner prints for renaming one or moving documents into one; `.out()`; two steps in the error reference | [7.0.3](https://www.mongodb.com/docs/manual/reference/operator/aggregation/out/) | Works on 7.0.50 | Yes, but no server older than 7.0.3 |
| `fn.getField({ field })` with a computed name, such as `f.key`. A constant name works on 7.0 | `fn`, pipeline builder reference. The type accepts any string expression | [7.2](https://www.mongodb.com/docs/manual/reference/operator/aggregation/getField/) | Error 5654600 or 5654601 | Yes |
| TTL index on a capped collection | TypeScript contract: `collectionOptions.capped` with `expireAfterSeconds` on an index. We found no rule that refuses the pair | [7.1](https://www.mongodb.com/docs/manual/release-notes/8.0/) | `CannotCreateIndex`, so the migration stops | Yes, the MongoDB commands; not through a contract |
| `fn.convert` to `binData` from a number; to `array` or `object` from a string; to `string` from an object, array or timestamp (`fn.toString_` too) | `fn`. The reference says "`to` takes any MongoDB type name" | [8.1 for numbers, 8.3 for the others, 9.0 for object to `binData`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/convert/) | `ConversionFailure`, the same as on 8.0.40 | Yes |

From a string to `binData`, or back, `fn.convert` fails on every server: MongoDB 8.0 and later want a `format`, which our helper does not take. On 7.0 an `onError` value is returned instead; on 8.0 and 9.0 the error comes through in spite of it.

## Behaves differently on 7.0

| What we offer | 7.0 | 8.0 and 9.0 | Ran |
| --- | --- | --- | --- |
| A filter for `null` or not `null` (`where({ x: null })`, `eq`, `ne`, `in`, `isNull`, `isNotNull`), and `lookup` and `include` on a null field | Also treats the old BSON type `undefined` as null | [`undefined` is not null](https://www.mongodb.com/docs/manual/release-notes/8.0-compatibility/). Matters only for old data: the driver does not write `undefined` | Yes |
| `densify` with two equal bounds, such as `[10, 10]` | Adds a document for the bound | [Adds none](https://www.mongodb.com/docs/manual/reference/operator/aggregation/densify/) | Yes |
| `densify` with `partitionByFields` and `bounds: 'full'` | Correct | A group that starts after the overall minimum got a second document for its own first value. Not in the manual; it looks like a server bug | Yes |
| `$rank` and `$denseRank` in `setWindowFields` (the operator name is the user's) | Null and a missing field rank apart | [They rank the same](https://www.mongodb.com/docs/manual/release-notes/8.0-compatibility/) | Yes |
| `geoNear` with a malformed GeoJSON type, such as `Pt` | Accepted | [Error](https://www.mongodb.com/docs/manual/release-notes/8.0-compatibility/) | Yes |
| Two partial indexes that differ only in letter case, under a case-insensitive collation | Both are created | [The second is refused, from 7.3](https://www.mongodb.com/docs/manual/core/index-partial/) | Yes |

## Atlas and search stages

`search`, `searchMeta` and `vectorSearch` do not work on a plain server of any version. All three servers refused them, 7.0 in other words than 8.0 and 9.0.

| Stage | Atlas | Self-managed | On a 7.0 minimum |
| --- | --- | --- | --- |
| [`$search`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/search/), [`$searchMeta`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/searchMeta/) | Yes; the manual names no minimum | 8.2, with MongoDB Search set up | Atlas only |
| [`$vectorSearch`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/vectorSearch/) | 6.0.11; the [list of stages](https://www.mongodb.com/docs/manual/reference/operator/aggregation-pipeline/) also says "new in 7.0.2" | 8.2, with MongoDB Vector Search set up | Atlas only |
| `$vectorSearch` inside `unionWith` | 8.0 | 8.2 | Not available |

Our reference says these stages "need MongoDB Atlas". Since 8.2 that is no longer the only way.

## Notes the documentation needs

1. `fn.getField`: a computed name needs MongoDB 7.2.
2. `fn.convert`: replace "any MongoDB type name" with the types that work on 7.0 (`double`, `string`, `objectId`, `bool`, `date`, `int`, `long`, `decimal`).
3. Time-series moves, and the error reference steps with `$out`: 7.0.3.
4. TTL on a capped collection: 7.1.
5. `docs/reference/mongodb-feature-support-priorities.md` still says "MongoDB 4.2+ including Atlas".

## Found on the way, about 9.0

- **A documented recovery step fails on 9.0.** The error reference copies a time-series collection with `$out` and the options `getCollectionInfos` reports. On 9.0 these include `fixedBucketing`, and the server answers "the 'fixedBucketing' option is not allowed in $out".
- **"MongoDB cannot rename a time-series collection" is untrue on 9.0**, which [can](https://www.mongodb.com/docs/manual/reference/command/renameCollection/). Our planner and the error reference say it.
- Contracts accept `expireAfterSeconds`, `storageEngine`, `indexOptionDefaults`, `bucketMaxSpanSeconds` and `bucketRoundingSeconds` as collection options, but `contractToMongoSchemaIR` leaves them out, so it appears that no migration applies them. From reading only, on every server version.

## What I checked

- **The code.** Every helper in `fn` and `acc`, every stage class, the expression classes, the filter and update operators of the pipeline builder and the ORM, the index and collection options of the contract, and the commands, checks and error codes of the runner, planner, verifier and introspection.
- **The documents.** The Mongo Pipeline Builder page, both package READMEs and `queries-mongo.md`. I searched the other MongoDB pages under `docs/reference`, the MongoDB Family page, `quickstart.md` and `runtime.md` for operators and versions rather than reading them in full. On prisma.io/docs, I read the MongoDB data modeling page and searched the other version 8 pages. That clone is from 24 December, five commits behind; the two that touch the documentation do not concern MongoDB.
- **MongoDB's manual.** The page of each operator, stage and command, in its current and 7.0 editions, searched for every version note; the compatibility pages for 8.0 and 9.0; the release notes for 7.0, 8.0, 8.3 and 9.0.
- **On the servers, each a single-node replica set.** 175 checks with every `fn` and `acc` helper and every stage except the three search stages, lowered by our own adapter. 173 gave the same result on all three; the others are the `densify` difference above and the order of `$addToSet`, which MongoDB does not promise. Then 136 checks of edge cases, index and collection options, time-series writes, and the errors the runner reads. Those used MongoDB commands I wrote in the form our code sends. The scripts are not kept in the repository.

The next features down, if the minimum ever moves: change stream pre- and post-images need 6.0; clustered collections and `fill` need 5.3; `$sortArray`, which writing our signature uses, and `firstN` and its relatives need 5.2.

## What I did not check

- Commands and pipelines users write themselves: `db.raw`, `rawCommand`, a `dataTransform` of their own, and operator names passed to `MongoAggOperator.of` or `MongoAggAccumulator.of`. For example, `$setUnion` and `$concatArrays` as accumulators need 8.1, and `$minMaxScaler` needs 8.2.
- A server older than 7.0.50. The 7.0.3 limit is from the manual.
- Atlas, sharded clusters, MongoDB Search on 8.2, and versions 7.1 to 7.3, 8.1, 8.2 and 8.3. Where 8.0 lacks something and 9.0 has it, the exact version is from the manual.
- Speed, query plans, and collation tables, which can differ between versions.
- Our own test suites, which I was told not to run. The evidence file records 890 tests passing on 7.0.50.
