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
- The driver record (ADR 219): one driver major at a time, and a new driver major is a breaking release. It rejects `^N || ^N+1` because the two majors' classes differ. Not yet checked: whether that still holds when an application installs only one copy.
- Required capabilities (ADR 335): every SQL target refuses a server older than its minimum when signing and migrating. A check of whether the server is a replica set would need a new kind of refusal in the framework.

## Still to run

- Our MongoDB tests on servers 7.0.50, 8.0.40 and 9.0.9.
- The same tests, and type checking, with driver 8.
- An application with driver 7 and one with driver 8, each with a single copy of `bson`.
