# What MongoDB does while it builds an index

Measured on 2026-12-24 with mongosh in containers. The fail point `hangAfterStartingIndexBuild` held a build open, and its client was killed with SIGKILL. The integration test `runner-unfinished-index.test.ts` covers a replica set and a standalone server of one version; this note keeps what it does not show. ADR 188, "An index that is still being built", rests on it.

## Which indexes are being built

`{ $collStats: { storageStats: {} } }`, as a user with only `readWrite`:

| Server | Versions | Ordinary and time-series collection |
| --- | --- | --- |
| Replica set | 7.0.50, 8.0.40, 8.3.18, 9.0.9 | `indexBuilds` names the index, `indexSizes` has it too |
| Standalone | 7.0.50, 8.0.40, 8.3.18, 9.0.9 | the same |

After the build, `indexBuilds` is empty. After a build that failed, the index is in neither field (8.0.40, 9.0.9).

A sharded collection on two shards, the build held on the second only, through `mongos` without access control (8.0.40, 9.0.9; ordinary collection):

| Read | Answer |
| --- | --- |
| `$collStats` | one document for each shard; the second names the index in `indexBuilds` |
| `listIndexes` with `includeBuildUUIDs` | every index as finished |

`listIndexes` with `includeBuildUUIDs`, on one server: a replica set reports the unfinished index of an ordinary collection as `{ buildUUID, spec }` (7.0.50, 8.0.40, 8.3.18, 9.0.9), for a user with only `readWrite` too. A standalone server lists it like a finished one (8.0.40, 8.3.18, 9.0.9).

## A unique build that fails on one of two shards

Two equal values on the second shard, a unique index created through `mongos` (8.0.40, 9.0.9; the primary shard is `s1`):

| Read | Answer |
| --- | --- |
| `createIndexes` | error 11000, also when it is sent again |
| `listIndexes` | lists the index, which `s1` has kept |
| `$collStats` | `s1` has the index in `indexSizes`, `s2` does not; nobody has it in `indexBuilds` |

After the equal values were repaired, `createIndexes` sent again created the index on `s2`, once through `prisma db update` and once in mongosh through `mongos`. `$collStats` then showed it on both shards, and `prisma db verify` passed (8.0.40).

With the equal values on `s1`, `s2` keeps the index and `listIndexes` does not list it.

Which shards answer `$collStats`: with all chunks on `s1`, only `s1`, also when `s2` held a chunk before; with all chunks on `s2` and none on the primary shard, only `s2`. `createIndexes` goes to the same shards. A collection that does not exist gives error 26.

## The same `createIndexes` again, through `mongos`

With the build held on one of two shards, it waits (`MaxTimeMSExpired` after 3 seconds with that limit), and returns `ok` when that build has ended (8.0.40, 9.0.9).

## The same `createIndexes` again, when the build fails

A unique index over two equal values, held open, with a second caller waiting. On 7.0.50, 8.0.40, 8.3.18 and 9.0.9 the server log shows a second build, registered for the waiting caller as soon as the first has failed. The error the caller gets names the second build. From 8.3.18:

```text
15:30:47.681 conn12 Index build: registering 2c335255
15:30:52.789 IndexBuildsCoordinatorMongod-0 Index build: failed 2c335255
15:30:52.789 conn18 Index build: registering afcffec6
15:30:52.894 IndexBuildsCoordinatorMongod-0 Index build: failed afcffec6
waiting caller: Index build failed: afcffec6…
```

## The same `createIndexes` on a finished index

8.0.40 and 9.0.9 agree. It returned in about 10 ms, also while another index of the collection was being built.

| Index in the database | Answer |
| --- | --- |
| Identical; built with `background`, `v: 1`, text index version 2 or 2dsphere version 2; on a collection with a default collation; a partial filter with its fields in another order | `all indexes already exist` |
| `hidden`, `prepareUnique`, or its own `storageEngine` options | 85, IndexOptionsConflict |
| A collation that sets a field the command does not | 86, IndexKeySpecsConflict |

## Rights

- `read`, `readWrite` and `dbAdmin` include `collStats` (8.0.40, 9.0.9). A user whose custom role lacks it gets error 13 for `$collStats`.
- A user whose custom role lacks `createIndex` gets error 13, `not authorized`, for `createIndexes` on an index that already exists (7.0.50, 8.0.40, 8.3.18, 9.0.9).

## Cost

200 collections with four indexes each, read one after another with the Node.js driver on the same machine (8.3.18, median of 5): `listIndexes` alone 73 ms, with `$collStats` 571 ms.
