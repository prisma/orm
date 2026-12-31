---
type: Subject Page
title: "Supported platforms"
description: "Which versions of Node.js, Bun, TypeScript and the databases Prisma ORM supports, what we promise for other platforms such as Cloudflare Workers, how we choose the versions and when they may change, and what a project has to bring. For example: an older version is added only if users need it, and our tests then run on it, too. How the serverless client behaves belongs to \"Runtime and middleware\", and how long a release of Prisma ORM is supported to \"Versions and support\"."
x-belongs-to: /design/overview.md
---

# Supported platforms

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Prisma ORM supports Node.js with PostgreSQL, MySQL, MariaDB, SQLite and MongoDB, each from a certain version on. Bun is supported on a best-effort basis. Prisma ORM can also run on other platforms, such as Cloudflare Workers, which we don't call supported.

By our rule, *supported* must never claim more than our tests cover: the oldest version that we support has to be one on which our tests run. We don't meet this rule everywhere. Our tests don't run on Bun, nor on the oldest supported versions of Node.js, MongoDB and SQLite, but on newer ones ([ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)). For Cloudflare Workers it is the other way round: we test an example application for it ([Serverless Deployment Guide](../../Serverless%20Deployment%20Guide.md)), but haven't added the platform to those that we support.

Prisma ORM is designed to run wherever its users' JavaScript runs, and to work with the frameworks and build tools that they have, today and as these change. Nothing in it should tie your application to one platform, because you shouldn't have to choose your platform by your ORM ([Principles](../principles.md#prisma-orm-must-fit-the-modern-javascript-landscape-it-must-run-wherever-your-javascript-runs-and-change-as-javascript-changes)). So more is possible than what we support.

Suppose that your application runs on Node.js 24.11 with PostgreSQL 16, and that you would like to move one of its pages to Cloudflare Workers. Both versions are supported. But 24.11 is the oldest supported version of Node.js 24, and our tests run only on a newer one.

## The oldest supported versions are Node.js 22.18, TypeScript 5.9 and, among the databases, for example PostgreSQL 15

Versions older than those in this table are untested and unsupported:

| | Supported versions |
| --- | --- |
| Node.js | 22.18 and later 22, 24.11 and later 24, and all from 26 on |
| Bun | from 1.2, on a best-effort basis |
| TypeScript | from 5.9 |
| PostgreSQL | from 15 |
| MySQL | from 8.4 |
| MariaDB | from 10.11 |
| SQLite | from 3.38. What counts is the library in the process that opens the file, usually the one in Node.js |
| MongoDB | from 8.0 |

[ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) has the reason for each row. Node.js 23 and 25 are missing because they never became long-term support releases.

**The versions of MySQL, MariaDB, SQLite and MongoDB may change in any release,** as long as Prisma ORM's packages for them are at Early Access. At release 8.0, all four are ([Versions and support](../../oss/versioning.md#maturity-levels)).

The commands that change a SQL database, sign it or compare it with a contract refuse a version that is too old. Your running application gets no such message, because its client doesn't check the version.

A server that is only compatible with MySQL counts by the version that it reports. Aurora MySQL 3 reports 8.0 and is refused, so you would have to move to Aurora MySQL 8.4. TiDB reports 8.0, too, unless you set its own setting `server-version` to 8.4 or later ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

## Node.js is supported, Bun is supported on a best-effort basis, and Cloudflare Workers is possible with PostgreSQL

Node.js is our primary runtime. Every other platform has less support, or none:

| Where the application runs | What to expect |
| --- | --- |
| Node.js | Supported |
| Bun | Supported on a best-effort basis. We don't run our tests on it |
| Deno | Not supported. Some commands fail there, such as `prisma orm init` |
| Cloudflare Workers | Not called supported, but possible with PostgreSQL, by the [serverless client](#a-serverless-client-for-postgresql-opens-a-connection-for-each-request). We test an example application for it |
| Other platforms that run code for each request, such as AWS Lambda | The same client is made for them. We have no example and no tests there |
| A mobile app or the browser | Prisma ORM's code can run there, because it is plain JavaScript, for example to [show the values of an enum](#an-application-loads-prisma-orm-as-plain-javascript-without-a-native-binary). We make no promise |

If you meet a fault, this applies:

- **Corrections** come in the newest release of Prisma ORM ([Versions and support](../../oss/versioning.md#supported-versions)).
- **A supported version** stays supported until [we may drop it](#we-support-an-older-version-only-if-users-need-it-and-our-tests-run-on-it). The four databases at Early Access are the exception: there, any release may change this.
- **On Bun,** we ask for a report with the version of Bun if the fault occurs only there.
- **On Deno,** faults that occur only there aren't corrected.
- **A security problem** is reported in private. We confirm within five business days that we have received it ([Security policy](../../../SECURITY.md)).

Nothing more is decided so far: neither whether and when a fault is corrected, nor what applies to one that occurs only on a platform that we don't call supported, such as Cloudflare Workers.

Deno isn't supported because its team is ending the development of the runtime. Deno still gets fixes for one more year, and nobody has committed to it after that. For this one year, we would have to add it to our tests and keep code for it.

An extension may need more than Prisma ORM itself. The one for Supabase, for example, is made only for Node.js and Bun.

## We support an older version only if users need it and our tests run on it

As a rule, we begin with the latest stable release of a runtime or a database, and run our tests on it. We add an older version if users have a concrete need for it, and the tests then run on that one, too. Adding a version breaks nobody's application, while dropping one forces its users to upgrade.

Our tests are to run against the oldest version of each row until we drop it. This is the rule from release 8.0 on. The top of this page names the gaps. The gaps for MongoDB and SQLite have to be settled before Prisma ORM's packages for them become *Generally Available*, the highest level of maturity ([ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)).

The oldest supported version of Node.js, TypeScript or PostgreSQL rises only in a new major version of Prisma ORM, or once the maker of the old version no longer supports it. This is a promise from release 8.0 on. For Bun, we keep to the same rule, but don't promise it. As long as the PostgreSQL project supports version 15, no release 8.x drops it. For the four databases at Early Access, the promise doesn't apply.

On PostgreSQL, we have lowered the oldest version from 17 to 15, because users needed it. Those who come from Prisma 7 with 15 or 16 would have been left out. Prisma ORM needed nothing that is newer than 15, and it turned out that our tests had been running on 15 all along. So you can stay on 16. It isn't 14, because we test nothing older than 15 ([ADR 248](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)).

## Only an application whose contract lists a capability needs a database version that has it

A *[capability](../glossary.md#capability)* is a special feature of a database or of a connection to it. Not every database has it, or not in every version. Prisma ORM uses one only if your *[contract](../glossary.md#contract)* lists it, and a database isn't signed if it lacks one that it has to provide. From version 17 on, for example, PostgreSQL can return the rows that a `MERGE` has written. If Prisma ORM came to use this, you could stay on 16, because your contract doesn't list this capability. So a new capability doesn't raise the oldest supported version.

A new function or data type of a database doesn't raise the oldest version either, and needs no capability. The package for the database, or an extension, adds it, and it affects only those who use it in a model or a query.

What Prisma ORM needs for itself can raise the oldest supported version. It keeps some tables of its own in each SQL database, for example to record with which contract the database is signed. On SQLite, these use an operator that came with version 3.38, and no contract can leave them out. So SQLite is supported from 3.38 on. If such a need came up for PostgreSQL, it would have to wait for the next major version, or until the PostgreSQL project no longer supports the old one.

## An application loads Prisma ORM as plain JavaScript, without a native binary

Prisma ORM can run in many places because the code that your application loads of it is plain JavaScript. A library that you choose yourself, such as one that connects to the database, may be something else. Prisma 6 had a native binary, written in Rust, which was hard to bundle and difficult to run in serverless and edge environments. The commands are another matter: the `prisma` tool, which is used in development and deploys, brings a compiled program.

Only one part, the *[driver](../glossary.md#driver)*, connects to the database, and you can exchange it. If a platform needs another kind of connection, you take another driver and keep your contract, provided that the new driver offers what the contract asks of a connection, such as transactions over several statements.

Code that sends no query needs no driver at all. In the browser, for example, your application can show the values of an enum with `@prisma/orm-postgres/static`.

## A serverless client for PostgreSQL opens a connection for each request

The *serverless client* is for platforms that run code for each request, such as Cloudflare Workers. It keeps no connection to the database. Each request that sends a query opens one, and closes it at the end. The ordinary client, which you use on your server, keeps a pool of connections open instead. A Worker may be discarded between two requests, so you can't rely on a connection that it keeps. This is your page in a Worker:

```ts
import postgresServerless from '@prisma/orm-postgres/serverless';

const postgres = postgresServerless({ contract });

// in each request that sends a query:
await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
const users = await db.orm.public.User.where({ country }).all();
```

The contract and the query are the same as on the server. The address comes from Hyperdrive here, Cloudflare's service that keeps connections to a database ready for Workers. One thing needs more care, because a request has only this one connection: while a transaction is open, a query that you don't send through the transaction runs inside it all the same, or waits forever ([Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)).

Of our packages, only the one for PostgreSQL has a serverless client. Where a platform keeps the process running, as with some Vercel functions, use the ordinary client.

## Commands that run migrations or read the contract signature shouldn't connect through a service that caches answers, as Hyperdrive can

A command that changes a database's schema, or reads or writes its *[contract signature](../glossary.md#contract-signature)* or its *[ledger](../glossary.md#ledger)*, the log of its changes, shouldn't connect through a service that answers queries from a cache, as Hyperdrive can. It could get an old answer, and apply a migration twice or leave one out. This includes commands that only read, such as `prisma db verify`. A service that shares connections and caches nothing isn't meant, and neither are your application's queries.

You run these commands in CI, in a deploy or on your own computer, and not in a request, so they can have a connection of their own ([Running a migration](migrations/running.md)).

## A project has to use ES modules

Prisma ORM is published only as ES modules, the module format of the JavaScript standard. An application whose own code is CommonJS, the older format of Node.js, isn't supported. Modern build tools work best with ES modules, and can leave out what your application doesn't use.

You needn't use TypeScript. If you do, your project has to set `strict`, and a `moduleResolution` that fits ES modules, such as `bundler`, and it gets accurate types only from the version in the table on.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 248: PostgreSQL floor lowered to 15](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)

**Pages of other subjects that concern this one**

- [ADR 222: Version support policy](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) (Versions and support): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.

**Pages that aren't binding**

- [TypeScript module settings for Prisma 8 projects](../../reference/typescript-module-settings.md): Which `tsconfig.json` settings a project with Prisma 8 needs, which ones fit a bundler, plain Node or an existing CommonJS project, and what `prisma orm init` writes or leaves alone in `tsconfig.json`, `package.json` and `db.ts`.

<!-- recall:end -->
