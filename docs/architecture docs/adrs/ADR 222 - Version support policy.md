---
type: ADR
title: "Version support policy"
description: "The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare."
x-belongs-to: "/oss/versioning.md"
x-concerns:
  - "/design/subjects/supported-platforms.md"
  - "/design/subjects/packages-and-layering.md"
  - "/design/subjects/declined-features.md"
---

# ADR 222 — Version support policy for Prisma Next

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Versions and support](../../oss/versioning.md). <!-- recall -->

**Status:** Accepted. Amended since:

- PostgreSQL floor lowered to 15 by [ADR 248](ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md).
- The CLI's copy of the server floors removed by [ADR 325](ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md).
- When a floor may rise brought in line with the published [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#what-may-still-change), 2026-11-30.
- MySQL, MariaDB and SQLite floors added, and enforced by signing and the migration commands ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)), 2026-12-04.
- Deno dropped: Prisma 8 does not support it, 2026-12-15.
- CI also runs the MongoDB tests on MongoDB 9.0, 2026-12-24.
- MongoDB floor lowered from 8.0 to 7.0.3 with the feature compatibility version 7.0, and enforced by signing and the migration commands, 2026-12-31.
- Node.js range widened from 24 or newer to `^22.18.0 || ^24.11.0 || >=26.0.0`, by a product decision of 2026-10-09 that gives every Prisma 8 tool the same range, 2026-12-22.

**Date:** 2026-05-31
**Linear:** TML-1810, TML-1809

---

## Decision

Prisma Next adopts an explicit version support policy with a single governing principle: **the supported floor for each dependency is a version our tests run against: the latest GA release when the floor is set.** We lower a floor only when a concrete user need justifies it. Until release 8.0 we raise floors freely. From release 8.0 a floor rises only in a new major version, or in an earlier release once the maker of that version of Node.js, Bun, TypeScript or the database no longer supports it, as the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#what-may-still-change) promises users for Node.js, TypeScript and databases; we hold Bun to the same rule. A declared floor must never claim broader compatibility than our own test infrastructure actually exercises, so from release 8.0 the tests keep running against each floor version until that floor rises.

For example, the PostgreSQL floor does not rise above 15 in 8.x releases, however many newer PostgreSQL versions come out, for as long as the PostgreSQL project supports PostgreSQL 15, and CI runs PostgreSQL 15 beside any newer version it adds. An 8.x release may drop Node.js 22 only once the Node.js project no longer supports it.

Some floors depart from this principle:

- **Node.js:** the range is `^22.18.0 || ^24.11.0 || >=26.0.0`, and CI runs only the version in `.tool-versions`, a Node.js 24. Node.js 22.18 and 26 are not run, and nothing in CI notices when a change uses something Node.js 22 lacks.
- **MongoDB:** the floor, 7.0.3, is not the latest GA release, so that a team on Prisma 6 does not have to upgrade its database before it moves to Prisma 8. The tests run a later release of 7.0, and a second CI job runs those that `scripts/test-mongodb.mjs` selects on 9.0. Nothing runs on 8.x.
- **Bun:** CI does not run it.
- **SQLite:** the floor is 3.38, the version whose `->` operator [Prisma's own tables](../../design/glossary.md#prisma-contract-space) (the contract signatures and the ledger) use. The tests run a newer SQLite: the repository pins Node 24.22.0 in `.tool-versions`, which bundles SQLite 3.53.4. Earlier releases in the supported Node.js range bundle an older SQLite, which a floor at the tested version would refuse.
- **MySQL and MariaDB:** the floors, 8.4 and 10.11, are not the latest GA releases. They are the long-term support lines CI runs, and they hold every feature in the capability tables, the same reasoning [ADR 248](ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md) gives for PostgreSQL 15. No feature audit like ADR 248's has been done for them.

The MongoDB, MySQL, MariaDB and SQLite packages are Early Access, a level at which the policy lets any release change what is supported, so no promise to users rests on those four departures yet. Each must be settled before its package becomes Generally Available. Node.js and Bun are separate gaps. For Node.js the promise holds from release 8.0 on, and it rests on runs by hand: the package tests passed on Node.js 22.18.0 in October 2026 ([prisma/orm#30669](https://github.com/prisma/orm/pull/30669)), and on 2026-12-22, 119 entry points of the published `8.0.0-rc.30` loaded on Node.js 22.18.0, 24.11.1 and 24.24.0. Closing either gap means adding the runtime to CI.

Deno is not supported. Cloudflare acquired Deno in October 2026, and the Deno team ends its development of the runtime: it gets bug and security fixes for one more year, and Deno Deploy shuts down within six months ([The New Stack](https://thenewstack.io/cloudflare-acquires-deno-ryan-dahl/)). The runtime stays open source, but no maintainer has committed to it after that year. The rule above would let us drop a Deno floor once Deno stops getting fixes, but keeping it until then would mean adding Deno to CI and keeping code paths for it for one year, for a runtime with no committed future. So for Deno:

- Prisma 8 declares no floor, and CI does not run it.
- The code has no paths of its own for it, with one exception: CLI telemetry still reports `deno` as the runtime, so we can see whether anyone runs Prisma there.
- Prisma does not check for Deno or refuse to run on it, but some commands fail there. `prisma orm init` finds where a package's exported path points by starting a child process of the running runtime with Node's command-line options; Node and Bun accept them, and the `deno` binary rejects them.

The ratified floor table:

| Dimension | Floor | Enforcement |
|---|---|---|
| Node.js | `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0` | documented; [prisma/orm#30669](https://github.com/prisma/orm/pull/30669) adds it as `engines.node` to every published package |
| TypeScript | `>=5.9` | optional `peerDependencies.typescript` on every publishable package + source-of-truth constant + drift test |
| PostgreSQL (server) | `15` (lowered from `17` by [ADR 248](ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)) | `POSTGRES_MIN_SERVER_VERSION` exported by `@internal/target-postgres/server-version-range`; signing and the migration commands refuse an older database; `postgres:15` CI service containers (`postgis/postgis:15-3.5` in the Package Tests job) + `docker-compose.yaml` |
| MySQL (server) | `8.4` | `MYSQL_MIN_SERVER_VERSION` exported by `@internal/target-mysql/server-version-range`; signing and the migration commands refuse an older database; `mysql:8.4` CI service container + `docker-compose.yaml` |
| MariaDB (server) | `10.11` | `MARIADB_MIN_SERVER_VERSION` exported by `@internal/target-mariadb/server-version-range`; signing and the migration commands refuse an older database; `mariadb:10.11` CI service container + `docker-compose.yaml` |
| SQLite (library) | `3.38` | `SQLITE_MIN_VERSION` exported by `@internal/target-sqlite/server-version-range`; signing and the migration commands refuse an older SQLite library; the tests run the SQLite bundled with CI's Node |
| MongoDB (server) | `7.0.3`, with the feature compatibility version 7.0 | `MONGO_MIN_SERVER_VERSION` exported by `@internal/target-mongo/server-version`; signing and the migration commands refuse an older server, and do not check the feature compatibility version; the tests run the version set in the root `package.json` under `config.mongodbMemoryServer`, and the CI job "MongoDB 9.0 Tests" runs them on 9.0 |
| Bun | `>=1.2` | documented; runtime detection already exists |

Additional constraints (documented, no enforcement overhead needed):

- **Module system**: ESM-only. No CommonJS entry points are published.
- **Consumer `tsconfig`**: `strict: true` is required, with `moduleResolution: "bundler"`, or `"nodenext"` or `"node16"` in a package whose `package.json` sets `"type": "module"` (each paired with a `module` value TypeScript accepts; Node 18 and Node 20 projects use `"node16"` resolution). The `prisma orm init` CLI configures these automatically.

---

## Context

Two issues drove this ADR. First, the repo had accumulated version drift: some packages declared `engines.node: ">=20"` while the root was `>=24`, and the DB server floors pre-dated the versions we actually test against (PostgreSQL 14, MongoDB 6.0 — both were current at project start but are now significantly behind). Second, there was no policy articulating how floors are chosen or changed, making it hard to reason about whether a given floor was deliberate or accidental.

The guiding insight: **lowering a floor is backwards-compatible; raising one is not.** Starting aggressive and lowering on demonstrated need costs nothing in compatibility. Starting conservative and being forced to raise costs users a dependency upgrade. We therefore start aggressive.

---

## Why these specific floors

**Node.js 22.18, 24.11 and 26**: The floor was 24, the Active LTS line when this policy was ratified. A product decision of 2026-10-09 widened it. A user meets the Prisma 8 tools one after another: `create-prisma`, the ORM packages, the `prisma` CLI and Composer. With one range, meeting one tool's requirement means meeting all of them, and the range the others already declare includes Node.js 22, which is a Long Term Support line. The three starting points:

- 22.18 is the first Node.js 22 release that runs `.ts` files without a flag. Users run `node migration.ts` to emit a migration.
- 24.11 is the first Long Term Support release of Node.js 24.
- 26 or newer covers current and future releases.

**TypeScript 5.9**: The latest GA release at the time this policy was ratified, and the version pinned in the workspace catalog. TypeScript peer declarations are optional because TypeScript is a dev-time tool — plain-JS consumers must not be forced to install it. The optional peer allows type-checking consumers to get type information without requiring it universally.

**PostgreSQL 15**: The floor was ratified at 17 (the latest GA release at the time, superseding our previous floor of 14) and lowered to 15 by [ADR 248](ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md), which records the feature audit and market context behind the change. The floor is exercised by the `postgres:15` service containers in `.github/workflows/ci.yml`, and by the `postgis/postgis:15-3.5` container of the Package Tests job, so it is directly tied to what CI runs.

**MongoDB 7.0.3**: The floor was 8.0, the latest GA release when this policy was ratified, and was lowered for teams that move from Prisma 6. It is not 7.0.0, because `$out` cannot write into a time-series collection before 7.0.3, and `migration plan` writes such copies. The feature compatibility version, a setting of the server, has to be 7.0 too, because a server on which it is 6.0 behaves like 6.0. So every supported server has everything Prisma offers that 8.0 has. MongoDB supports 7.0 until 31 August 2027, and ended its support for 6.0 in July 2025. Our test infra uses `mongodb-memory-server`, which starts the MongoDB version set in the root `package.json` under `config.mongodbMemoryServer`, a release of 7.0. A second CI job runs the MongoDB tests on 9.0, because Atlas, MongoDB's hosted service, moves its Free and Flex clusters to a new major version by itself. MongoDB fully supports server 9.0 from driver 7.6 on, as [Supported versions](../../design/subjects/supported-platforms.md#database-servers) says.

**MySQL 8.4 and MariaDB 10.11**: The long-term support lines that CI's service containers run, not the latest GA releases (see the departures above). Every feature in the capability tables is in them. A server that reports a MySQL 8.0 version is below the MySQL floor and is refused; [ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) lists which MySQL-compatible servers that covers.

**SQLite 3.38**: SQLite has no server; the version is that of the library in the process that opens the file, for Node usually the SQLite it bundles. 3.38 added the `->` operator that Prisma's own tables use. It is below the version CI runs, as described above.

**Bun ≥1.2**: The first release of Bun that we have successfully tested against. Runtime detection already exists in the codebase; no enforcement beyond documentation is needed for now.

---

## How the policy is enforced

### Node.js engines

The published packages do not declare the range yet. Of those of release 8.0, only `@prisma/orm-better-auth` has an `engines.node`, and it still says `>=24`, so a package manager may warn about it on Node.js 22. [prisma/orm#30669](https://github.com/prisma/orm/pull/30669) puts the range on every published package and adds a lint that keeps it there.

`tsdown` takes its output target from `engines.node`, and the packages in this repository say `>=24`. So the published JavaScript is built for Node.js 24. In October 2026 a build for Node.js 22.18 was identical, file by file. Nothing checks that it stays so until prisma/orm#30669 merges.

### TypeScript peer

Every publishable package declares:

```json
"peerDependencies": { "typescript": ">=5.9" },
"peerDependenciesMeta": { "typescript": { "optional": true } }
```

The workspace-level source of truth is `MIN_TYPESCRIPT_PEER` in `scripts/validate-typescript-peer.mjs`. A lint check (`pnpm lint:manifests`) asserts that every publishable package's peer declaration matches this constant. When raising the TypeScript floor, the correct sequence is:

1. Update `MIN_TYPESCRIPT_PEER` in `scripts/validate-typescript-peer.mjs`.
2. Run `pnpm lint:manifests` to identify affected packages.
3. Update each package's `peerDependencies.typescript` accordingly.
4. Run `pnpm install` to reconcile the lockfile.

`typescript` is the only optional peer a published package may declare, and every required peer of a dependency a published package bundles must be one of its own dependencies or peers. Optional peers of a dependency, such as the compression libraries `mongodb` can use, are left to the application. pnpm installs one copy of a package for each way its peers resolve, so an optional peer that resolves differently in two packages of one workspace gives each its own copy of the package, and the `prisma` CLI refuses to run beside a second copy of `@prisma/orm-toolchain` (`CLI.SECOND_PACKAGE_COPY`). `packages/0-shared/publish-surface/test/peer-resolution.test.ts` checks both rules. The `typescript` peer can still split copies: a workspace whose packages resolve different TypeScript versions, such as TypeScript 7 in one package and 5.9 in another, gets one copy of every published package per version. Such a workspace must resolve one TypeScript version for the packages that use Prisma.

### DB server versions

Each target package is the authoritative source of truth for its database server floor: a constant it exports (`MONGO_MIN_SERVER_VERSION` from MongoDB's `server-version` entry point; `POSTGRES_MIN_SERVER_VERSION`, `MYSQL_MIN_SERVER_VERSION`, `MARIADB_MIN_SERVER_VERSION` and `SQLITE_MIN_VERSION` from each SQL target's `server-version-range` entry point, `src/core/server-version-range.ts`). On PostgreSQL the constant is the first entry of the list of supported versions; on MySQL, MariaDB and SQLite it is written directly. On every SQL target a test checks that the first row of its table of the capabilities each version provides is the constant, and signing and the migration commands refuse a database older than it, as they do on MongoDB, which has no such table ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)). A target's `package.json` carries no Prisma configuration or metadata; Prisma 8 reads configuration only from `prisma.config.ts`.

`prisma orm init` takes the floor from the facade too. Since [ADR 325](ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md), the PostgreSQL and MongoDB init contributions read the constant for their `serverRequirement`, and the CLI keeps no copy. There is nothing to drift, so there is no drift test. The MySQL, MariaDB and SQLite init contributions set no `serverRequirement` yet, so `init --probe-db` does not check their floor.

The correct sequence for raising a DB floor:

Where each SQL target keeps its floor and its table, in its target package:

| Target | Floor constant (`src/core/server-version-range.ts`) | Capability table (`src/core/server-version.ts`) |
| --- | --- | --- |
| PostgreSQL | `POSTGRES_MIN_SERVER_VERSION`, the first entry of `postgresVersions` | `postgresCapabilitiesByVersion` |
| MySQL | `MYSQL_MIN_SERVER_VERSION` | `mysqlCapabilitiesByVersion` |
| MariaDB | `MARIADB_MIN_SERVER_VERSION` | `mariadbCapabilitiesByVersion` |
| SQLite | `SQLITE_MIN_VERSION` | `sqliteCapabilitiesByVersion` |

MongoDB's constant, `MONGO_MIN_SERVER_VERSION`, is in its target's `src/core/server-version.ts`.

1. Update the floor. On PostgreSQL, remove the versions below the new floor from `postgresVersions`, whose first entry is the constant. On MySQL, MariaDB and SQLite, change the constant. On MongoDB, change its constant.
2. On a SQL target, make the capability table's first row the new floor. The test that pins the table then fails until its expected rows are updated too. A raised floor removes the rows below it and their exported lists, such as `postgres15`, which is a breaking change. When no row exists at the new floor, add one: raising MySQL from 8.4 to 9.4 replaces the row `'8.4'` with `'9.4'`, holding at least what `'8.4'` held, and the facade's `mysql8_4` with `mysql9_4`.
3. Update the test infrastructure to match the new floor. For PostgreSQL, MySQL and MariaDB, that is the service-container image tags in `.github/workflows/ci.yml` (for PostgreSQL, the `postgis/postgis` tag too, whose first part is the Postgres version) and the `docker-compose.yaml` image tag. For MongoDB, it is the `mongod` version the tests download: `config.mongodbMemoryServer.version` in the root `package.json`. The CI job "MongoDB 9.0 Tests" sets another version, `MONGOMS_VERSION` in `.github/workflows/ci.yml`: keep it newer than the first, or remove the job. SQLite has no container: its tests use the SQLite of the Node CI runs, which must be at least the new floor.

---

## Consequences

- The `prisma-next init` scaffold's `.env.example` and the "Requirements" section of `prisma-next.md` reflect accurate, tested server floors (PostgreSQL 15 per [ADR 248](ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md), MongoDB 7.0.3) rather than the out-of-date values that preceded this ADR.
- Consumers running PostgreSQL 14 or older, or MongoDB before 7.0.3, are outside our supported range; PostgreSQL 15 and 16 and MongoDB 7.0.3 are supported. Given that PostgreSQL 14 reaches end of life in November 2026 and MongoDB 6.x is well behind the current release, this is an acceptable trade-off.
- Consumers running MySQL 8.0 to 8.3, MariaDB before 10.11, or a MySQL-compatible server that reports a MySQL 8.0 version, such as Aurora MySQL 3 or TiDB, are refused by signing and the migration commands ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) lists the cases and their remedies). These packages are Early Access, and the capability tables are built on what MySQL 8.4 and MariaDB 10.11 provide, so a server below them would have been checked against features it may lack.
- The TypeScript optional peer declaration allows downstream tooling (IDEs, LSPs, type-checking pipelines) to surface correct minimum version requirements without forcing a hard install dependency.
- Raising any floor in the future requires updating the corresponding source-of-truth field (see the sequences above). The TypeScript drift check makes silent drift impossible in CI; the server floors have one source each.
