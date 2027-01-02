---
type: Subject Page
title: "Supported platforms"
description: "On which runtimes, databases and versions of TypeScript Prisma 8 runs, with the oldest supported version, and what an application's `tsconfig.json` has to set. For example, PostgreSQL 15 is the oldest supported version, and Deno isn't supported. The oldest versions of MySQL, MariaDB and SQLite are in ADR 222. How such a minimum may change belongs to \"Versions and support\", and so does how mature the package for a database is. That packages contain ES modules only belongs to \"Packages and layering\"."
x-belongs-to: "/design/overview.md"
---

# Supported versions

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

This page states the minimum versions of each runtime, database, and tool that Prisma 8 supports. These are hard floors, not "tested with" suggestions: versions below the listed minimums are untested and unsupported.

See [ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) for the rationale and the policy that governs how these floors change over time. The PostgreSQL floor was lowered from 17 to 15 by [ADR 248](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md), which also records what PostgreSQL 16 and 17 would offer and the market data behind the choice.

## Runtime

| Runtime | Minimum version |
|---|---|
| Node.js | 22.18 on the 22 line, 24.11 on the 24 line, or 26 |
| Bun | 1.2 |

Node.js is the primary supported runtime. As a version range, that is `^22.18.0 || ^24.11.0 || >=26.0.0`. Node.js 23 and 25 are not in it, because they never became long-term support releases. Our CI runs the tests on one version only, the one in [`.tool-versions`](../../../.tool-versions), so a problem on another supported version may reach you before we see it: please report it as a bug. `@prisma/orm-better-auth` 8.0.1 still declares Node.js 24 or newer in its `package.json`, so a package manager may warn about it on Node.js 22. The README that `prisma orm init` writes into a new project still says Node.js 24 LTS or newer.

Bun is supported on a best-effort basis; if you encounter a Bun-specific issue, please file an issue and include your Bun version.

Deno is not supported. Nothing tests Prisma 8 on Deno, some commands such as `prisma orm init` fail there, and Deno-specific issues will not be fixed. [ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) records why.

## Database servers

| Database | Minimum version |
|---|---|
| PostgreSQL | 15 |
| MongoDB | 7.0.3, with the feature compatibility version 7.0 |

`db init`, `db update`, `db sign`, `db verify` and `db migrate` refuse a MongoDB server that is older than 7.0.3 or whose version they can't read, as they do on the SQL databases. `db migrate` does so when it has something to write, and `db verify` when it reads the schema. The client doesn't check the version, so an application keeps running. MongoDB [supports 7.0 until 31 August 2027](https://www.mongodb.com/legal/support-policy/lifecycles), and a Prisma 8 release after that date may drop it.

A server upgraded from MongoDB 6.0 keeps the [feature compatibility version](https://www.mongodb.com/docs/manual/reference/command/setFeatureCompatibilityVersion/) 6.0 until an administrator raises it, and behaves like 6.0 until then. The commands don't check this setting, because only a role such as `clusterMonitor` may read it: a check would pass for the user that deploys, and refuse the same database for an administrator. Services that imitate MongoDB, such as Azure Cosmos DB and Amazon DocumentDB, are judged by the version they report, and are not supported, whichever version that is.

Prisma 8 supports MongoDB 9.0, with one known exception: MongoDB 9.0 refuses to copy documents between two collections whose default collations differ with an aggregation that ends in `$merge` and states no collation, as Prisma's do (error 51183, "Cannot find index to verify that join fields will be unique"). A migration that moves documents between such collections fails there, and so do the documented steps that copy them back with `$merge`. MongoDB 7.0 and 8.0 accept the copy. Our CI runs the MongoDB tests on MongoDB 7.0, and most of them on 9.0 too, but not on 8.x. MongoDB fully supports MongoDB 9.0 only from version 7.6 of its Node.js driver, the `mongodb` package, as its [compatibility table](https://www.mongodb.com/docs/drivers/compatibility/) says, so use that version or a later 7.x with MongoDB 9.0. For now, our own tests on 9.0 run with driver 7.5.

The minimum version for each database is a constant the target package exports (`POSTGRES_MIN_SERVER_VERSION` from PostgreSQL's `server-version-range` entry point, `MONGO_MIN_SERVER_VERSION` from MongoDB's `server-version` entry point) ([ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)). The `prisma orm init` scaffold takes it from the target package and generates a `.env.example` with a `# Requires <db> >= <version>` comment so fresh users see the requirement before they connect.

## TypeScript

**Minimum: 5.9**

TypeScript is declared as an optional peer dependency on every published package. "Optional" means Prisma 8 does not require you to install TypeScript — plain-JS consumers are unaffected. When TypeScript is present, version 5.9 or newer is required to get accurate types.

The minimum TypeScript version is the source-of-truth constant `MIN_TYPESCRIPT_PEER` in `scripts/validate-typescript-peer.mjs`. A CI lint gate (`pnpm lint:manifests`) verifies that every publishable package's peer declaration matches this constant.

## Consumer `tsconfig` requirements

Your project's `tsconfig.json` must set:

```jsonc
{
  "compilerOptions": {
    "moduleResolution": "bundler",
    "strict": true
  }
}
```

`"module": "nodenext"` with `"moduleResolution": "nodenext"` works too in a package whose `package.json` sets `"type": "module"`, so such a project keeps that pair. So do `"module": "node18"` and `"node20"`, which pair with `"moduleResolution": "node16"` or `"nodenext"` — TypeScript has no `node18` or `node20` resolution mode. Without `"type": "module"`, these modes compile the scaffolded `db.ts` as CommonJS, where TypeScript rejects its `with { type: "json" }` import, so `prisma orm init` moves such a project to `preserve` / `bundler`.

The `prisma orm init` command configures these automatically. If you are integrating Prisma 8 into an existing project, `prisma orm init` merges the options your `tsconfig.json` is missing and leaves a supported pair alone.

## Module system

Prisma 8 is ESM-only. Every published package is `"type": "module"` and ships only `.mjs` entry points. CommonJS consumers (`require()`, `"type": "commonjs"`) are not supported.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 248: PostgreSQL floor lowered to 15](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md): The oldest supported version of PostgreSQL is 15, not 17, because it is the oldest one that CI runs, and the SQL that Prisma sends needs no newer one. If a feature of PostgreSQL 16 or 17 becomes useful, it is added as a capability that a contract can require, and the minimum stays.

**Pages of other subjects that concern this one**

- [ADR 222: Version support policy](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) (Versions and support): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.

**Pages that aren't binding**

- [TypeScript module settings for Prisma 8 projects](../../reference/typescript-module-settings.md): Which `tsconfig.json` settings a project with Prisma 8 needs, which ones fit a bundler, plain Node or an existing CommonJS project, and what `prisma orm init` writes or leaves alone in `tsconfig.json`, `package.json` and `db.ts`.

<!-- recall:end -->
