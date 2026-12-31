---
type: Subject Page
title: "Supported platforms"
description: "Which versions of Node.js, Bun, TypeScript and the databases Prisma ORM supports, what we promise for other platforms such as Cloudflare Workers, how we choose the versions and when they may change, and what a project has to bring. For example: an older version is added only if users need it, and our tests then run on it, too. How the serverless client behaves belongs to \"Runtime and middleware\", and how long a release of Prisma ORM is supported to \"Versions and support\"."
x-belongs-to: /design/overview.md
---

# Supported platforms

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Prisma ORM supports Node.js with PostgreSQL, MySQL, MariaDB, SQLite and MongoDB, each from a certain version on.[^POS-91606] Bun is supported on a best-effort basis.[^POS-28420] Prisma ORM can also run on other platforms, such as Cloudflare Workers, which we don't call supported.[^POS-271020]

[^POS-91606]: **POS-91606.** Node.js must be the primary supported runtime. *Scope:* Node.js, Bun and Deno. The supported versions are in the user documentation and in ADR 222.
[^POS-28420]: **POS-28420.** Bun must be supported on a best-effort basis. *Scope:* Bun from the oldest supported version on. If a fault occurs only there, we ask for a report with the version of Bun.
[^POS-271020]: **POS-271020.** Prisma ORM may run on platforms other than Node.js and Bun, but we call none of them supported and promise nothing for them. *Scope:* Platforms that run code for each request, such as Cloudflare Workers and AWS Lambda, a mobile app and the browser. The serverless client for PostgreSQL is made for the former. We test an example application only for Cloudflare Workers. It isn't decided what applies to a fault that occurs only on such a platform. On Deno, such faults aren't corrected (POS-80985).

By our rule, *supported* must never claim more than our tests cover: the oldest version that we support has to be one on which our tests run.[^POS-78155] We don't meet this rule everywhere. Our tests don't run on Bun, nor on the oldest supported versions of Node.js, MongoDB and SQLite, but on newer ones ([ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)). For Cloudflare Workers it is the other way round: we test an example application for it ([Serverless Deployment Guide](../../Serverless%20Deployment%20Guide.md)), but haven't added the platform to those that we support.

[^POS-78155]: **POS-78155.** What we declare as supported must never go beyond what our tests cover. *Scope:* Versions of Node.js, Bun, TypeScript and the databases. ADR 222 lists where the tests don't meet this yet, for example for Bun.

Prisma ORM is designed to run wherever its users' JavaScript runs, and to work with the frameworks and build tools that they have, today and as these change.[^PRI-349229] Nothing in it should tie your application to one platform, because you shouldn't have to choose your platform by your ORM ([Principles](../principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it)). So more is possible than what we support.

[^PRI-349229]: **PRI-349229.** **It runs wherever your JavaScript runs** Prisma ORM runs wherever JavaScript runs, and works with the frameworks and build tools that an application already uses. *Explained in:* [Principles: Principles](../principles.md#principles), [Principles: Prisma ORM must run wherever your JavaScript runs, and change with it](../principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it)

Suppose that your application runs on Node.js 24.11 with PostgreSQL 16, and that you would like to move one of its pages to Cloudflare Workers. Both versions are supported. But 24.11 is the oldest supported version of Node.js 24, and our tests run only on a newer one.

## Older runtimes and databases are untested and unsupported

These are the oldest versions that we support:

| | Supported versions |
| --- | --- |
| Node.js | 22.18 and later 22, 24.11 and later 24, and all from 26 on[^POS-96269] |
| Bun | from 1.2, on a best-effort basis[^POS-141106] |
| TypeScript | from 5.9[^POS-261095] |
| PostgreSQL | from 15[^POS-15262] |
| MySQL | from 8.4 |
| MariaDB | from 10.11[^POS-247564] |
| SQLite | from 3.38. What counts is the library in the process that opens the file, usually the one in Node.js[^POS-543709] |
| MongoDB | from 8.0[^POS-282325] |

[^POS-96269]: **POS-96269.** A version that is older than the oldest supported one isn't supported. *Scope:* Node.js, Bun, TypeScript and the databases. Node.js has an oldest supported version in each line, 22.18 and 24.11, and from 26 on every version is supported. Node.js 23 and 25 aren't supported at all.
[^POS-141106]: **POS-141106.** The oldest supported version of Bun must be 1.2. *Scope:* Bun, which is supported on a best-effort basis. It is the first version with which we have tested Prisma ORM successfully.
[^POS-261095]: **POS-261095.** The oldest supported version of TypeScript must be 5.9. *Scope:* Every project that uses TypeScript, until the version may rise, in a new major version of Prisma ORM or once its maker no longer supports it.
[^POS-15262]: **POS-15262.** The oldest supported version of PostgreSQL must be 15. *Scope:* Until it may rise, in a new major version of Prisma ORM or once the PostgreSQL project no longer supports it, or until users need an older one and the tests run against it.
[^POS-247564]: **POS-247564.** The oldest supported version of MySQL must be 8.4, and that of MariaDB 10.11. *Scope:* Servers of these versions, which are the lines with long-term support on which our tests run. While the packages for both are at Early Access, any release may change this.
[^POS-543709]: **POS-543709.** The oldest supported version of SQLite must be 3.38. *Scope:* The library in the process that opens the file, usually the one in Node.js. Prisma ORM's own tables use an operator that came with this version, and no contract can leave them out. While the package for SQLite is at Early Access, any release may change this.
[^POS-282325]: **POS-282325.** The oldest supported version of MongoDB must be 8.0. *Scope:* Every MongoDB server. Our tests run on newer versions so far. While the package for MongoDB is at Early Access, any release may change this.

[ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) has the reason for each row. Node.js 23 and 25 are missing because they never became long-term support releases.[^POS-96269]

**The versions of MySQL, MariaDB, SQLite and MongoDB may change in any release,** as long as Prisma ORM's packages for them are at Early Access.[^POS-35896] At release 8.0, all four are ([Versions and support](../../oss/versioning.md#maturity-levels)).

[^POS-35896]: **POS-35896.** The oldest supported version may rise only in a new major version of Prisma ORM, or once the maker of that version no longer supports it. *Scope:* Node.js, TypeScript and the databases, as a promise to users, and Bun, by the same rule, from release 8.0 on. For a database whose package is below Generally Available, neither holds: any release may change the oldest supported version.

The commands that change a SQL database, sign it or compare it with a contract refuse a version that is too old. Your running application gets no such message, because its client doesn't check the version.[^POS-60946]

[^POS-60946]: **POS-60946.** A database older than the oldest supported version must always be refused. *Scope:* `db sign`, `db init`, `db update`, `db migrate` and `db verify`, on SQL databases, whatever the contract requires. `db migrate --dry-run` and `db verify --signature-only` don't check the version, and neither does a client. *Explained in:* [Adding a database](databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

A server that is only compatible with MySQL counts by the version that it reports.[^POS-66896] Aurora MySQL 3 reports 8.0 and is refused, so you would have to move to Aurora MySQL 8.4. TiDB reports 8.0, too, unless you set its own setting `server-version` to 8.4 or later ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

[^POS-66896]: **POS-66896.** A server that calls itself MySQL must be judged by the version that it reports. *Scope:* Every such server, also one that is only compatible with MySQL. If it reports a version older than the oldest supported one, it is refused, and has to be upgraded, or set to report the version as which it behaves. Aurora MySQL 3 reports 8.0, so its users have to move to Aurora MySQL 8.4. TiDB reports 8.0, too, unless its setting `server-version` is 8.4 or later. *Explained in:* [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

## Node.js is the only fully supported runtime

Node.js is our primary runtime.[^POS-91606] Every other platform has less support, or none:

| Where the application runs | What to expect |
| --- | --- |
| Node.js | Supported |
| Bun | Supported on a best-effort basis.[^POS-28420] We don't run our tests on it |
| Deno | Not supported. Some commands fail there, such as `prisma orm init`[^POS-80985] |
| Cloudflare Workers | Not called supported, but possible with PostgreSQL, by the [serverless client](#a-serverless-client-for-postgresql-opens-a-connection-for-each-request). We test an example application for it |
| Other platforms that run code for each request, such as AWS Lambda | The same client is made for them. We have no example and no tests there |
| A mobile app or the browser | Prisma ORM's code can run there, because it is plain JavaScript[^POS-73028], for example to [show the values of an enum](#an-application-loads-prisma-orm-as-plain-javascript-without-a-native-binary). We make no promise[^POS-271020] |

[^POS-80985]: **POS-80985.** Deno isn't supported, and faults that are specific to it won't be corrected. *Scope:* Prisma 8, since December 2026. Prisma ORM doesn't check for Deno or refuse to run on it, but some commands fail there, such as `orm init`.
[^POS-73028]: **POS-73028.** An application must be able to load Prisma ORM as plain JavaScript, without a native binary. *Scope:* The code of Prisma ORM that runs in an application. This says nothing about tools for development, such as `prisma`, which brings esbuild, nor about a library that the application chooses itself. *Explained in:* [Principles](../principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it)

If you meet a fault, this applies:

- **Corrections** come in the newest release of Prisma ORM ([Versions and support](../../oss/versioning.md#supported-versions)).[^POS-392777]
- **A supported version** stays supported until [we may drop it](#we-support-older-versions-only-if-users-need-them). The four databases at Early Access are the exception: there, any release may change this.[^POS-35896]
- **On Bun,** we ask for a report with the version of Bun if the fault occurs only there.[^POS-28420]
- **On Deno,** faults that occur only there aren't corrected.[^POS-80985]
- **A security problem** is reported in private. We confirm within five business days that we have received it ([Security policy](../../../SECURITY.md)).[^POS-256269]

[^POS-392777]: **POS-392777.** A fault in Prisma 8 must be corrected in the newest release only. *Scope:* Every correction, also of a security problem, while Prisma 8 is the newest major version. Whoever needs it has to upgrade. Whether and when a fault is corrected isn't decided in general.
[^POS-256269]: **POS-256269.** A security problem has to be reported in private, and we must confirm within five business days that we have received the report. *Scope:* Every security problem in Prisma ORM, through GitHub's form for private reports or by email, and never as a public issue. The confirmation promises no date for a correction.

Nothing more is decided so far: neither whether and when a fault is corrected, nor what applies to one that occurs only on a platform that we don't call supported, such as Cloudflare Workers.[^POS-271020]

Deno isn't supported because its team is ending the development of the runtime. Deno still gets fixes for one more year, and nobody has committed to it after that.[^ASM-632268] For this one year, we would have to add it to our tests and keep code for it.[^POS-80985]

[^ASM-632268]: **ASM-632268.** The team of Deno is ending the development of the runtime, and nobody has committed to it after the one year in which it still gets fixes.

An extension may need more than Prisma ORM itself. The one for Supabase, for example, is made only for Node.js and Bun.[^POS-341098]

[^POS-341098]: **POS-341098.** An extension may be made for fewer platforms than Prisma ORM itself. *Scope:* Extensions for a database service or a library that needs more, as an exception to PRI-349229. The one for Supabase, for example, is made only for Node.js and Bun.

## We support older versions only if users need them

As a rule, we begin with the latest stable release of a runtime or a database, and run our tests on it.[^POS-68234] We add an older version if users have a concrete need for it, and the tests then run on that one, too.[^POS-15581] Adding a version breaks nobody's application, while dropping one forces its users to upgrade.[^ASM-933016]

[^POS-68234]: **POS-68234.** The oldest supported version should at first be the latest stable release that our tests run against. *Scope:* Node.js, Bun, TypeScript and the databases, when we begin to support one. ADR 222 names the exceptions, such as the long-term support lines of MySQL and MariaDB. *Explained in:* [Purpose](../purpose.md#who-it-is-for)
[^POS-15581]: **POS-15581.** We may add support for an older version only if users have a concrete need for it. *Scope:* Node.js, Bun, TypeScript and the databases. The tests must then run against this version. *Explained in:* [Principles](../principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it), [Purpose](../purpose.md#who-it-is-for)
[^ASM-933016]: **ASM-933016.** To support an older version as well breaks nobody's application, while to drop one forces its users to upgrade.

Our tests are to run against the oldest version of each row until we drop it. This is the rule from release 8.0 on.[^POS-55354] The top of this page names the gaps. The gaps for MongoDB and SQLite have to be settled before Prisma ORM's packages for them become *Generally Available*, the highest level of maturity ([ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)).[^POS-455121]

[^POS-55354]: **POS-55354.** The tests must run against each oldest supported version until it rises. *Scope:* Node.js, Bun, TypeScript and the databases, from release 8.0 on. ADR 222 lists where this isn't so yet.
[^POS-455121]: **POS-455121.** Prisma ORM's package for a database can become Generally Available only once our tests run on the oldest supported version of this database. *Scope:* Every database. It concerns MongoDB and SQLite, where the tests run only on newer versions so far. The gap may also be closed by another oldest version, as long as the package is at Early Access.

The oldest supported version of Node.js, TypeScript or PostgreSQL rises only in a new major version of Prisma ORM, or once the maker of the old version no longer supports it. This is a promise from release 8.0 on. For Bun, we keep to the same rule, but don't promise it.[^POS-35896] As long as the PostgreSQL project supports version 15, no release 8.x drops it.[^POS-15262] For the four databases at Early Access, the promise doesn't apply.

On PostgreSQL, we have lowered the oldest version from 17 to 15, because users needed it. Those who come from Prisma 7 with 15 or 16 would have been left out. Prisma ORM needed nothing that is newer than 15, and it turned out that our tests had been running on 15 all along. So you can stay on 16. It isn't 14, because we test nothing older than 15 ([ADR 248](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)).[^POS-15262]

## A new capability doesn't raise the oldest supported version

A *[capability](../glossary.md#capability)* is a special feature of a database or of a connection to it. Not every database has it, or not in every version. Prisma ORM uses one only if your *[contract](../glossary.md#contract)* lists it, and a database isn't signed if it lacks one that it has to provide.[^POS-88275] From version 17 on, for example, PostgreSQL can return the rows that a `MERGE` has written. If Prisma ORM came to use this, you could stay on 16, because your contract doesn't list this capability.[^POS-31843] So a new capability doesn't raise the oldest supported version.[^POS-22345]

[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Scope:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Explained in:* [Data contract](data-contract.md#the-signature-says-which-contract-a-database-was-checked-against), [Databases](databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Adding a database: Your target extends a similar one, or brings every part itself](databases/adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself), [Adding a database: The target descriptor describes your database to Prisma ORM](databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm), [Adding a database: Your target lists only the capabilities that its database has](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [The planner and the runner](migrations/planner-and-runner.md#the-runner-never-adds-or-changes-an-operation), [Running a migration](migrations/running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database), [Verifying and signing a database](migrations/verifying.md#db-sign-signs-a-database-only-if-it-satisfies-the-contract)
[^POS-31843]: **POS-31843.** If Prisma ORM writes other SQL because of a new feature of a database, the feature must become a capability. *Scope:* Every SQL database, if not every supported version has the feature. The new SQL is written only for a contract that lists the capability. A new function or data type is no capability: the target or extension that brings it registers it. What every user of a newer version gets by itself, such as a faster plan, needs none either.
[^POS-22345]: **POS-22345.** The use of a new feature of a database must not be a reason to raise the oldest supported version. *Scope:* Every database.

A new function or data type of a database doesn't raise the oldest version either, and needs no capability.[^POS-22345] The package for the database, or an extension, adds it, and it affects only those who use it in a model or a query.[^POS-31843]

What Prisma ORM needs for itself can raise the oldest supported version.[^POS-301670] It keeps some tables of its own in each SQL database, for example to record with which contract the database is signed. On SQLite, these use an operator that came with version 3.38, and no contract can leave them out. So SQLite is supported from 3.38 on.[^POS-543709] If such a need came up for PostgreSQL, it would have to wait for the next major version, or until the PostgreSQL project no longer supports the old one.[^POS-35896]

[^POS-301670]: **POS-301670.** The oldest supported version of a database may rise because of what Prisma ORM needs for itself on every database of this kind. *Scope:* Everything that no contract can leave out, such as the tables that Prisma ORM keeps in each SQL database, as an exception to POS-22345. When the version may rise is settled by POS-35896: on PostgreSQL, only in a new major version, or once the PostgreSQL project no longer supports the old one.

## An application loads Prisma ORM as plain JavaScript, without a native binary

Prisma ORM can run in many places because the code that your application loads of it is plain JavaScript. A library that you choose yourself, such as one that connects to the database, may be something else. Prisma 6 had a native binary, written in Rust, which was hard to bundle and difficult to run in serverless and edge environments. The commands are another matter: the `prisma` tool, which is used in development and deploys, brings a compiled program.[^POS-73028]

Only one part, the *[driver](../glossary.md#driver)*, connects to the database, and you can exchange it.[^POS-25855] If a platform needs another kind of connection, you take another driver and keep your contract, provided that the new driver offers what the contract asks of a connection, such as transactions over several statements.[^POS-97604]

[^POS-25855]: **POS-25855.** Only the driver may connect to the database, send statements, and begin, commit or roll back transactions. *Scope:* Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own. *Explained in:* [Glossary](../glossary.md#driver), [Databases: A target consists of a descriptor, an adapter and a driver](databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The driver manages connections and transactions](databases.md#the-driver-manages-connections-and-transactions), [Databases: Differences between databases belong in the target or the family](databases.md#differences-between-databases-belong-in-the-target-or-the-family), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-97604]: **POS-97604.** An application must be able to change its driver and keep its contract, if the new driver provides what the contract requires of a connection. *Scope:* Every driver for the same database. *Explained in:* [Databases](databases.md#you-usually-import-one-package-such-as-prismaorm-mysql)

Code that sends no query needs no driver at all. In the browser, for example, your application can show the values of an enum with `@prisma/orm-postgres/static`.[^POS-32319]

[^POS-32319]: **POS-32319.** Code that sends no query must be able to use the contract without loading the driver. *Scope:* Applications on every database, through the entry point `/static` of the package for it, such as `@prisma/orm-postgres/static`. An example is code in the browser that shows the values of an enum.

## A serverless client for PostgreSQL opens a connection for each request

The *serverless client* is for platforms that run code for each request, such as Cloudflare Workers. It keeps no connection to the database. Each request that sends a query opens one, and closes it at the end.[^POS-56561] The ordinary client, which you use on your server, keeps a pool of connections open instead.[^POS-33961] A Worker may be discarded between two requests, so you can't rely on a connection that it keeps.[^ASM-218821] This is your page in a Worker:

[^POS-56561]: **POS-56561.** The serverless client must hold no database connection itself, and each request that sends a query must open its own. *Scope:* PostgreSQL, with `postgresServerless`, for platforms that run code for each request, such as Cloudflare Workers. *Explained in:* [Glossary](../glossary.md#client), [Runtime and middleware](runtime-and-middleware.md#one-client-serves-your-whole-application), [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request)
[^POS-33961]: **POS-33961.** An application whose process serves many requests should create its client once and share it between them. *Scope:* Applications on a server that runs for a long time. The driver keeps a pool of connections, except on SQLite, or if the application has passed a single client of `pg`. On a platform that runs code for each request, an application with PostgreSQL uses the serverless client instead. *Explained in:* [Runtime and middleware](runtime-and-middleware.md#one-client-serves-your-whole-application), [Creating and closing a client: Creating and closing a client](runtime-and-middleware/client.md#creating-and-closing-a-client), [Creating and closing a client: Once a client is connected, it can't switch to another database](runtime-and-middleware/client.md#once-a-client-is-connected-it-cant-switch-to-another-database)
[^ASM-218821]: **ASM-218821.** A platform that runs code for each request may discard an application between two requests, so nobody can rely on a connection that was kept from an earlier one. *Explained in:* [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request)

```ts
import postgresServerless from '@prisma/orm-postgres/serverless';

const postgres = postgresServerless({ contract });

// in each request that sends a query:
await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
const users = await db.orm.public.User.where({ country }).all();
```

The contract and the query are the same as on the server.[^POS-90064] The address comes from Hyperdrive here, Cloudflare's service that keeps connections to a database ready for Workers. One thing needs more care, because a request has only this one connection: while a transaction is open, a query that you don't send through the transaction runs inside it all the same, or waits forever ([Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request)).[^POS-27620]

[^POS-90064]: **POS-90064.** A connection of the serverless client must have everything that the client made by `postgres()` has, except `connect`. *Scope:* PostgreSQL. Code that was written for `db` of the one then also works with the other, if it sends every query in a transaction through `tx`, ends a loop over rows before the next query if `cursor` is set, and awaits every query before the connection is closed. A function for both types its parameter as `PostgresServerlessConnection<Contract>`, because `PostgresClient<Contract>` refuses a connection. *Explained in:* [Glossary](../glossary.md#client), [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request)
[^POS-27620]: **POS-27620.** Inside the function passed to `db.transaction`, all queries have to go through `tx`. *Scope:* SQL databases. A query sent through `db` runs outside of the transaction if the client's pool has another connection. If the pool has only one, it waits for it and fails. On SQLite, where the driver opens a connection of its own for each transaction, it also runs outside, and a write can fail because the open transaction keeps the database locked. On a PostgreSQL client with a single connection and no pool, which is a connection of the serverless client or a client that was given a single client of the library `pg`, it runs inside the transaction, or waits forever if it needs a connection of its own. *Explained in:* [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request), [Transactions](runtime-and-middleware/transactions.md#in-a-transaction-you-write-queries-on-tx-instead-of-db)

Of our packages, only the one for PostgreSQL has a serverless client.[^POS-908597] Where a platform keeps the process running, as with some Vercel functions, use the ordinary client.[^POS-63985]

[^POS-908597]: **POS-908597.** Only PostgreSQL has a serverless client. *Scope:* Prisma ORM's own packages. An application on another database that runs on a platform with code for each request gets no help from them.
[^POS-63985]: **POS-63985.** On a serverless platform that keeps the process running, an application should use the ordinary client. *Scope:* PostgreSQL, for example with some Vercel functions.

## Commands shouldn't connect through a service that answers from a cache

A command that changes a database's schema, or reads or writes its *[contract signature](../glossary.md#contract-signature)* or its *[ledger](../glossary.md#ledger)*, the log of its changes, shouldn't connect through a service that answers queries from a cache, as Hyperdrive can. It could get an old answer, and apply a migration twice or leave one out. This includes commands that only read, such as `prisma db verify`. A service that shares connections and caches nothing isn't meant, and neither are your application's queries.[^POS-21336]

[^POS-21336]: **POS-21336.** The commands that change the schema of a database, or read or write its contract signature or its ledger, should not connect through a service that answers queries from a cache. *Scope:* `db migrate`, also with `--dry-run`, `db init`, `db update`, `db sign`, `db verify`, `migration status` and `migration log`, wherever they run, for example not through Hyperdrive. With an old answer about which migrations have been applied, one could be applied twice or be left out. A pooler that caches nothing isn't meant, and neither are the queries of an application. *Explained in:* [Running a migration](migrations/running.md#db-migrate-takes-the-shortest-path-to-the-target-contract)

You run these commands in CI, in a deploy or on your own computer, and not in a request[^POS-86730], so they can have a connection of their own ([Running a migration](migrations/running.md)).

[^POS-86730]: **POS-86730.** Every command that changes the schema of a database must be run in a process that goes on until the work is done, and not in a serverless request. *Scope:* `db migrate`, `db init` and `db update`, in CI, in a deploy or on a developer's computer. *Explained in:* [Running a migration](migrations/running.md#db-migrate-takes-the-shortest-path-to-the-target-contract)

## A project has to use ES modules

Prisma ORM is published only as ES modules, the module format of the JavaScript standard.[^POS-36928] An application whose own code is CommonJS, the older format of Node.js, isn't supported.[^POS-48942] Modern build tools work best with ES modules, and can leave out what your application doesn't use.

[^POS-36928]: **POS-36928.** Prisma ORM must be published only as ES modules, without entry points for CommonJS. *Scope:* Every published package, also of extensions. *Explained in:* [Principles: Prisma ORM must run wherever your JavaScript runs, and change with it](../principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it), [Principles: Your application carries only what it imports](../principles.md#your-application-carries-only-what-it-imports), [Purpose](../purpose.md#who-it-is-for), [What a published package contains](packages-and-layering/published-packages.md#bundlers-can-leave-out-what-an-application-doesnt-need)
[^POS-48942]: **POS-48942.** A project that uses CommonJS isn't supported. *Scope:* Every application whose own code is CommonJS, with `require()` or `"type": "commonjs"`. This doesn't say that such a project can't work.

You needn't use TypeScript.[^POS-79675] If you do, your project has to set `strict`, and a `moduleResolution` that fits ES modules, such as `bundler`, or `nodenext` or `node16` in a package with `"type": "module"`[^POS-20503], and it gets accurate types only from the version in the table on.[^POS-84604]

[^POS-79675]: **POS-79675.** Nobody must have to install TypeScript to use Prisma ORM. *Scope:* Every application. A project in JavaScript works without it.
[^POS-20503]: **POS-20503.** A TypeScript project that uses Prisma ORM has to set `strict`, and a `moduleResolution` that fits ES modules. *Scope:* The `tsconfig.json` of every such project: `bundler`, or `nodenext` or `node16` in a package with `"type": "module"`.
[^POS-84604]: **POS-84604.** Prisma ORM promises accurate types only from the oldest supported version of TypeScript on. *Scope:* Every project that uses TypeScript.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 248: PostgreSQL floor lowered to 15](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)

**Pages of other subjects that concern this one**

- [ADR 222: Version support policy](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) (Versions and support): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.

**Other pages**

- [TypeScript module settings for Prisma 8 projects](../../reference/typescript-module-settings.md): Which `tsconfig.json` settings a project with Prisma 8 needs, which ones fit a bundler, plain Node or an existing CommonJS project, and what `prisma orm init` writes or leaves alone in `tsconfig.json`, `package.json` and `db.ts`.

<!-- recall:end -->
