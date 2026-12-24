# What MongoDB does while it builds an index

Measured on 2026-12-24 with mongosh in containers. The fail point `hangAfterStartingIndexBuild` held a build open, and its client was killed with SIGKILL. The integration test `runner-unfinished-index.test.ts` covers a replica set and a standalone server of one version; this note keeps what it does not show. ADR 188, "An index that is still being built", rests on it.

## Is an unfinished index marked?

| Server | `listIndexes` with `includeBuildUUIDs` | with `includeIndexBuildInfo` |
| --- | --- | --- |
| Replica set: 7.0.50, 8.0.40, 8.3.18, 9.0.9 | yes, `{ buildUUID, spec }` | yes, `{ indexBuildInfo, spec }` |
| `mongos` with one shard: 8.0.40, 9.0.9 | yes | yes |
| Standalone: 8.0.40, 8.3.18, 9.0.9 | no | no |

A time-series collection differs. With an index on a field of its `metaField` held open on a replica set:

| Server | plain `listIndexes` | with `includeBuildUUIDs` |
| --- | --- | --- |
| 7.0.50, 8.0.40, 8.3.18 | lists it | leaves it out |
| 9.0.9 | lists it | `{ buildUUID, spec }` |

Once the build had ended, all four listed it with the option too. The same `createIndexes` waited on all four.

On the replica sets, a user with only `readWrite` got the same answer as root. That user, and one with `dbAdmin` as well, was refused `$indexStats` and `$currentOp` with `allUsers: true`.

## The same `createIndexes` again, through `mongos`

It waits for the build, and returns `all indexes already exist` when the build has ended (8.0.40, 9.0.9).

## The same `createIndexes` on a finished index

8.0.40 and 9.0.9 agree. It returned in about 10 ms, also while another index of the collection was being built.

| Index in the database | Answer |
| --- | --- |
| Identical; built with `background`, `v: 1`, text index version 2 or 2dsphere version 2; on a collection with a default collation; a partial filter with its fields in another order | `all indexes already exist` |
| `hidden`, `prepareUnique`, or its own `storageEngine` options | 85, IndexOptionsConflict |
| A collation that sets a field the command does not | 86, IndexKeySpecsConflict |
