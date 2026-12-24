# MongoDB driver and server versions: evidence

Working notes, started 2026-12-24 against `main` at `a992a9c81c`. No design is agreed yet. Tickets: TML-4265, TML-4102, TML-4180, TML-2320, TML-4018.

## What Prisma 8 does today

- `@prisma/orm-mongo` and `@prisma/orm-target-mongo` list `mongodb` as a peer at `^7.0.0`. The build pins `^7.4.0`, and `@prisma/orm-family-mongo` lists that as an ordinary dependency.
- `@internal/target-mongo` imports `bson` directly, and `@prisma/orm-target-mongo` lists it as an ordinary dependency. The driver refuses BSON values from another major version of `bson`.
- `MONGO_MIN_SERVER_VERSION` is `8.0`, and only `prisma orm init` reads it. No other command checks the server's version.
- The tests run only MongoDB 8.2.6.

## Servers

Dates from MongoDB's [lifecycle schedule](https://www.mongodb.com/legal/support-policy/lifecycles), self-managed releases:

| Version | Released | End of life |
| --- | --- | --- |
| 9.0 | September 2026 | 31 October 2031 |
| 8.3 | May 2026 | 31 October 2029 |
| 8.2 | September 2025 | 31 July 2026 |
| 8.0 | October 2024 | 31 October 2029 |
| 7.0 | August 2023 | 31 August 2027 |
| 6.0 | July 2022 | 31 July 2025 |

- The one version our tests run has reached end of life.
- Atlas no longer supports 6.0. It moves Free and Flex clusters to the newest version by itself, once several patch releases are out ([Atlas FAQ](https://www.mongodb.com/docs/atlas/reference/faq/database/)). So users can reach 9.0 without choosing it.
- Prisma 6 documents 4.2 as its oldest self-hosted MongoDB. We have found no count of the server versions its users run.
- Closest public figures: [Percona's telemetry](https://www.percona.com/blog/percona-server-for-mongodb-8-3-technical-preview-is-now-available/) for its own MongoDB build, July 2026: 8.0 47.6%, 7.0 33.1%, 6.0 16.0%, 5.0 3.6%. It does not cover Atlas or MongoDB's own builds, gives no sample size, and predates 9.0.

## Drivers

- `mongodb` 8.0.0 was published on 2026-12-21. It needs Node.js 22.24; Prisma 8 supports 22.18.
- Registry downloads in the last week: driver 7 48.2%, driver 6 34.4%, driver 8 0.1%. Mongoose 9.13.6 depends on `mongodb` `~7.9`.
- MongoDB's [compatibility table](https://www.mongodb.com/docs/drivers/compatibility/): 7.6 and later fully support server 9.0, 7.3 to 7.5 partially, and earlier 7.x is not tested with it. It has no row for driver 8 yet.
- From the [8.0.0 release notes](https://github.com/mongodb/node-mongodb-native/releases/tag/v8.0.0), what could reach our code: `bson` 8 refuses values made by `bson` 7; `createIndex` no longer drops options it does not know; `Timestamp` is no longer a `Long`; numeric constructors refuse malformed strings.

## The rules that apply

- The version support policy (ADR 222): we claim only versions our tests run. A minimum rises only in a new major version, or once its maker stops supporting it. Lowering one is always possible.
- The driver record (ADR 219): one driver major at a time, and a new driver major is a breaking release. It rejects `^N || ^N+1` because the two majors' classes differ. With one copy installed there is only one set of classes, and our build passed its tests on either major (see the trials).
- Required capabilities (ADR 335): every SQL target refuses a server older than its minimum when signing and migrating. A check of whether the server is a replica set would need a new kind of refusal in the framework.

## Trials, run on 2026-12-24

890 tests against a real server: 658 in `test/integration/test/mongo`, and 232 in the adapter, driver, facade and ORM packages.

The driver is 7.5.0, from the lockfile, or 8.0.0.

| Server | Driver 7 | Driver 8 |
| --- | --- | --- |
| 7.0.50 | all pass | not run |
| 8.0.40 | all pass | all pass |
| 9.0.9 | 10 fail | the same 10 fail |

- **Driver 8 at run time.** The build made with driver 7 passed unchanged with `mongodb` and `bson` 8.0.0 installed.
- **Driver 8 in type checking.** Two errors: `CreateIndexCommand` (`ddl-commands.ts`) and `CreateIndexWireCommand` (`wire-commands.ts`) implement the driver's `CreateIndexOptions`, which no longer holds index options. The other 17 MongoDB packages check clean.
- **`bson`.** Drivers 7.10.1 and 8.0.0 each refuse an `ObjectId` made by the other. Both drivers export every BSON class our target imports from `bson`, and `EJSON` as `BSON.EJSON`. Importing them from `mongodb` would load the whole driver: 159 files and about 115 ms, against 2 files and 12 to 19 ms for `bson`.
- **Server 9.0, time-series collections.** 9.0 reports a new `fixedBucketing` value. Our planner reads it as a change to an option that cannot change, and refuses to plan from the live database, even when nothing changed. It accounts for most of the failures. No user can meet it today: the contract builder gives every managed time-series collection a validator, which MongoDB refuses (TML-4131). Our tests build such contracts without one.
- **Server 9.0, other failures.** Dropping an index that does not exist succeeds, where 8.0 refuses it. One test expects a different document id in a validation failure; not looked into yet.
- **Test library.** `mongodb-memory-server` 11.2.0 cannot start a 9.0 replica set; 12.1.0 can.

## A copy that outlives its connection (TML-4481)

Run on 2026-12-24 on 7.0.50, 8.0.40, 8.2.6 and 9.0.9. When a migration's copy loses its connection, we print a query and say to wait until it lists nothing.

- **That query misses a running `$merge` on every version.** On 7.0 to 8.2 it found one in 0.4% to 17% of the polls. On 9.0 it found simple ones always, and one with an update pipeline in 6%. It always found `$out` into a regular collection.
- **The cause:** while the copy writes a document, `$currentOp` shows that inner update in place of the aggregate.
- **A query that leaves out known reads, and lists everything else in the database, missed no copy** in 52,737 polls.
- **Documents can be lost.** On 8.0.40, emptying the source after the empty answer lost 42,352 of 60,000 documents. Following our text to the letter lost none, because it also says to compare the two collections.

## Two ways a `$merge` differs on 9.0

Run on 2026-12-24 on 7.0.50, 8.0.40 and 9.0.9.

- **Different collations.** 9.0.9 refuses a `$merge` between two collections whose default collations differ: error 51183, "Cannot find index to verify that join fields will be unique". 7.0 and 8.0 accept it. Setting the collation `simple` on the aggregate helped when the target had none. Setting `vi` did not help when the target had `vi`. `$out` works.
- **Validation.** When a default `$merge` meets an existing document, 7.0 and 8.0 validate the merged result. 9.0.9 rejects it when the document as sent does not fit, even if the result would.

## Not run

- Server 7.0 with driver 8, and MongoDB 8.3.
- The command-line journeys and the example applications on any other server or driver.
- The oldest 7.x drivers our range accepts.
- Atlas, a sharded cluster, and services that imitate MongoDB.
