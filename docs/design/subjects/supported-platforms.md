---
type: Subject Page
title: "Supported platforms"
description: "On which JavaScript platforms Prisma ORM runs and what makes this possible, what it does where platforms differ, in which module format it is published, and how we decide which versions of runtimes, databases and TypeScript are supported. For example: CommonJS isn't supported, and a new feature of a database doesn't raise the oldest supported version. How the serverless client is used belongs to \"Runtime and middleware\", and how long a release of Prisma ORM is supported to \"Versions and support\"."
x-presents: [POS-36928, POS-22345]
x-belongs-to: /design/overview.md
---

# Supported platforms

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Prisma ORM must run wherever its users' JavaScript runs: on a server as well as in a serverless function or at the edge, on machines close to the user.[^POS-34763] It must also work with the frameworks and build tools that users already have, today and as these change.[^POS-16599] A *platform* is whatever runs an application's JavaScript, from a program such as Node.js to a service such as Cloudflare Workers. Users shouldn't have to choose theirs by their ORM ([Principles](../principles.md#prisma-orm-must-run-wherever-its-users-javascript-runs)).

[^POS-34763]: **POS-34763.** Prisma ORM must be designed to run wherever its users' JavaScript runs. *Applies to:* On a server, in a serverless function, at the edge, in a mobile app and in the browser. This is an aim for the design, and doesn't mean that every platform and version is supported: Deno, for example, isn't, and the extension for Supabase isn't made for edge runtimes.
[^POS-16599]: **POS-16599.** Prisma ORM must work with the frameworks and build tools that users already have, today and as these change. *Applies to:* Every framework and build tool for JavaScript. This is an aim for the design.

This is an aim for the design: nothing in Prisma ORM should tie an application to one platform.[^POS-73766] It doesn't follow that we support every platform and version, so this page begins with the runtimes and versions that we support. Then it explains how Prisma ORM is designed to run on different platforms, and what it needs from a project. The oldest supported versions of Node.js, TypeScript and the databases are listed in the user documentation, under [Supported versions](https://www.prisma.io/docs/orm/supported-versions).

[^POS-73766]: **POS-73766.** Nothing in Prisma ORM should tie an application to one platform. *Applies to:* All code that an application loads. This is an aim for the design, and no ban on using a module of Node.js. A part that is made for a single database or library may need what this one needs, and the extension for Supabase is made only for Node.js and Bun.

## Node.js is the primary runtime, Bun is best effort, and Deno isn't supported

Node.js, Bun and Deno are *JavaScript runtimes*, programs that run JavaScript outside of a browser. This section is about these three only. What Prisma ORM has for serverless platforms is explained [below](#the-serverless-client-for-postgresql-opens-a-connection-for-each-request).

- **Node.js** is the primary supported runtime.[^POS-91606]
- **Bun** is supported on a best-effort basis. If a fault occurs only there, we ask for a report with the version of Bun.[^POS-28420]
- **Deno** isn't supported. Faults that are specific to Deno won't be corrected.[^POS-80985] Some commands of Prisma ORM, such as `prisma orm init`, also fail there. [ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) records the reason, as of December 2026: the Deno team ends its development of the runtime. It still gets fixes for one more year, but to support it for that one year, we would have to add it to our tests and keep code for it, and no maintainer has committed to it after that.

[^POS-91606]: **POS-91606.** Node.js must be the primary supported runtime. *Applies to:* Node.js, Bun and Deno. The supported versions are in the user documentation and in ADR 222.
[^POS-28420]: **POS-28420.** Bun must be supported on a best-effort basis. *Applies to:* Bun from the oldest supported version on. If a fault occurs only there, we ask for a report with the version of Bun.
[^POS-80985]: **POS-80985.** Deno isn't supported, and faults that are specific to it won't be corrected. *Applies to:* Prisma 8, since December 2026. Prisma ORM doesn't check for Deno or refuse to run on it, but some commands fail there, such as `orm init`.

## We add support for an older version of Node.js or a database only if users need it

What we declare as supported must never go beyond what our tests cover.[^POS-78155] So from release 8.0 of Prisma ORM on, the tests keep running against each oldest supported version until it rises.[^POS-55354] Anything older is untested and unsupported, and so are Node.js 23 and 25, which never became long-term support releases.[^POS-96269] [ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) also lists where the tests don't meet this rule yet, for example for Bun.

[^POS-78155]: **POS-78155.** What we declare as supported must never go beyond what our tests cover. *Applies to:* Versions of Node.js, Bun, TypeScript and the databases. ADR 222 lists where the tests don't meet this yet, for example for Bun.
[^POS-55354]: **POS-55354.** The tests must run against each oldest supported version until it rises. *Applies to:* Node.js, Bun, TypeScript and the databases, from release 8.0 on. ADR 222 lists where this isn't so yet.
[^POS-96269]: **POS-96269.** A version that is older than the oldest supported one isn't supported. *Applies to:* Node.js, Bun, TypeScript and the databases. Node.js has an oldest supported version in each line, 22.18 and 24.11, and from 26 on every version is supported. Node.js 23 and 25 aren't supported at all.

As a rule, we start with the latest stable release that our tests run against.[^POS-68234] Only a concrete need of users is a reason to support an older one.[^POS-15581] Adding an older version breaks nobody's application, while dropping one forces users to upgrade. So from release 8.0 on, the oldest supported version rises only in a new major version of Prisma ORM, or once the maker of that version, such as the PostgreSQL project, no longer supports it.[^POS-35896] We promise this to users for Node.js, TypeScript and databases, and keep to the same rule for Bun. The promise doesn't cover packages below the level Generally Available ([Versions and support](../../oss/versioning.md#maturity-levels)).

[^POS-68234]: **POS-68234.** The oldest supported version should at first be the latest stable release that our tests run against. *Applies to:* Node.js, Bun, TypeScript and the databases, when we begin to support one. ADR 222 names the exceptions, such as the long-term support lines of MySQL and MariaDB.
[^POS-15581]: **POS-15581.** We may add support for an older version only if users have a concrete need for it. *Applies to:* Node.js, Bun, TypeScript and the databases. The tests must then run against this version.
[^POS-35896]: **POS-35896.** The oldest supported version may rise only in a new major version of Prisma ORM, or once the maker of that version no longer supports it. *Applies to:* Node.js, TypeScript and the databases, as a promise to users, and Bun, by the same rule, from release 8.0 on. For a database whose package is below Generally Available, neither holds: any release may change the oldest supported version.

For PostgreSQL, we first chose version 17, because we believed that our tests ran against it. In fact, they ran on 15. Prisma ORM also needed nothing newer, and users who come from Prisma 7 with version 15 or 16 would have been left out. So the oldest supported version is now 15.[^POS-15262] It isn't lower, because we test nothing older ([ADR 248](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)).

[^POS-15262]: **POS-15262.** The oldest supported version of PostgreSQL must be 15. *Applies to:* Until it may rise, in a new major version of Prisma ORM or once the PostgreSQL project no longer supports it, or until users need an older one and the tests run against it.

## An application loads Prisma ORM as plain JavaScript, without a native binary

A *native binary* is a program or library that was compiled for one operating system and one type of processor. Prisma 6 had one, written in Rust. It was hard to bundle with an application, and difficult to run in serverless and edge environments. Prisma 8 is written in TypeScript, and an application loads it as JavaScript.[^POS-73028] This makes it possible for its code to run inside a framework, in serverless and edge environments, in a mobile app and in the browser.

[^POS-73028]: **POS-73028.** An application must be able to load Prisma ORM as plain JavaScript, without a native binary. *Applies to:* The code of Prisma ORM that runs in an application. This says nothing about tools for development, such as `prisma`, which brings esbuild, nor about a library that the application chooses itself.

Prisma ORM generates no client code either.[^POS-24901] Its *client*, the object with which an application runs its queries, works from the *[contract](../glossary.md#contract)*, a file that describes the data that the application needs ([Data contract](data-contract.md#queries-take-their-types-from-the-contract-without-generated-client-code)).

[^POS-24901]: **POS-24901.** Prisma ORM must generate no client code: `contract.d.ts` contains only types, and the query builders and the ORM client create their methods from the contract while the application runs. *Applies to:* Every application. *Why:* [Data contract](data-contract.md#queries-take-their-types-from-the-contract-without-generated-client-code)

Some platforms lack a part of JavaScript itself, such as `Temporal`, its newer types for dates and times. The types that a team gets by default need nothing of this kind:[^POS-14000] a moment in time is read as JavaScript's `Date` object, and a calendar date as text. An application needs `Temporal` only if its team chooses a type that is read as a `Temporal` value ([Types and values](types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)).

[^POS-14000]: **POS-14000.** The types for dates and times that a team gets by default must not need `Temporal`. *Applies to:* Convenience types such as `DateTime` and `Date`. Only a type that is read as a `Temporal` value needs it, and the team has to choose it.

## The driver connects to the database, and declares the connection's capabilities

The *[driver](../glossary.md#driver)* is the part of Prisma ORM that connects to the database and sends the statements.[^POS-25855] It works behind the client, and uses a library such as `pg` for PostgreSQL. It also has to deal with the limits of a connection. If a proxy refuses large messages, for example, the driver can compress them, send them in parts, or report an error.[^POS-16326]

[^POS-25855]: **POS-25855.** Only the driver may connect to the database, send statements, and begin, commit or roll back transactions. *Applies to:* Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own. *Why:* [Databases: A database target consists of a target descriptor, an adapter and a driver](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The driver manages connections and transactions](databases.md#the-driver-manages-connections-and-transactions), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-16326]: **POS-16326.** The driver must deal with the limits of the way to the database: it sends in portions or compresses, or reports an error that Prisma ORM's errors can express. *Applies to:* Every driver, for example with the largest request that an HTTP proxy lets through. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#in-an-application-the-driver-is-created-without-a-url-and-connected-later-with-connect)

What a connection can do may differ, too. Prisma ORM calls a feature that not every database or connection has a *[capability](../glossary.md#capability)*. The contract lists those that the application requires. Some must be provided by the database, and others by the connection, such as a transaction that stays open over several statements. The *[target](../glossary.md#target)*, which is Prisma ORM's support for one database, declares what each version of the database provides, and the driver what its connection provides ([Capabilities](databases/capabilities.md)).[^POS-74677]

[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Applies to:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Why:* [Databases: The target descriptor supplies a database's types, migration operations and capabilities](databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [Databases: The contract lists the capabilities that the application requires, such as `RETURNING`](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-target-descriptor-declares-the-capabilities-of-a-database-and-the-driver-those-of-a-connection), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)

So an application can change its driver and keep its contract, as long as the new one provides what the contract requires of a connection.[^POS-97604] The design leaves room even for a driver that sends each query over HTTP[^POS-57191] ([Databases](databases.md#an-application-usually-imports-its-database-target-through-a-facade-such-as-prismaorm-mysql)).

[^POS-97604]: **POS-97604.** An application must be able to change its driver and keep its contract, if the new driver provides what the contract requires of a connection. *Applies to:* Every driver for the same database.
[^POS-57191]: **POS-57191.** A database target must consist of a target descriptor, an adapter and a driver, kept separate so that one can be exchanged. *Applies to:* Every target. An application that reaches PostgreSQL over HTTP, for example, uses another driver with the same target descriptor and adapter. *Why:* [Databases](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Target descriptor, adapter and driver in detail](databases/parts.md#target-descriptor-adapter-and-driver-in-detail)

Code that sends no query needs no driver, for example code in the browser that shows the values of an enum from the contract.[^POS-32319] For this, the package for PostgreSQL has the entry point `@prisma/orm-postgres/static`, which doesn't load the driver.

[^POS-32319]: **POS-32319.** Code that sends no query must be able to use the contract without loading the driver. *Applies to:* Applications on every database, through the entry point `/static` of the package for it, such as `@prisma/orm-postgres/static`. An example is code in the browser that shows the values of an enum.

## The serverless client for PostgreSQL opens a connection for each request

Suppose that a web application runs on a server with Node.js, and stores its users in PostgreSQL 16. One of its pages lists the users of a country. Its team now wants to move this page to Cloudflare Workers, a serverless platform.

A server runs for a long time, so its client keeps a pool of connections, which gives each query a free one. Cloudflare Workers, AWS Lambda and Vercel functions can discard an application between two requests, or let it wait idle. A connection that was kept from an earlier request may then be closed without the application knowing it. If requests that run at the same time share a single connection, the queries of one also wait for those of another, or even run inside its transaction.

The *serverless client* is made for such platforms. It uses the same driver as the client on the server, but holds no connection itself.[^POS-56561][^POS-69634] Where the process is kept running, as with some Vercel functions, an application uses the ordinary client.[^POS-63985] This is how the team lists the users in the Worker:

[^POS-56561]: **POS-56561.** The serverless client must hold no database connection itself, and each request that sends a query must open its own. *Applies to:* PostgreSQL, with `postgresServerless`, for platforms that run code for each request, such as Cloudflare Workers. *Why:* [Runtime and middleware](runtime-and-middleware.md#an-application-creates-its-client-once-and-the-client-connects-when-it-is-first-used), [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)
[^POS-69634]: **POS-69634.** The serverless client must use the same driver as the client on a server. *Applies to:* PostgreSQL.
[^POS-63985]: **POS-63985.** On a serverless platform that keeps the process running, an application should use the ordinary client. *Applies to:* PostgreSQL, for example with some Vercel functions.

```ts
import postgresServerless from '@prisma/orm-postgres/serverless';

const postgres = postgresServerless({ contract });

// in each request that sends a query:
await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
const users = await db.orm.public.User.where({ country }).all();
```

`connect` opens the connection, and `await using` closes it when the function ends. The contract and the query stay as they were on the server.[^POS-90064] The client is another one, and the request opens the connection.

[^POS-90064]: **POS-90064.** A connection of the serverless client must have everything that the client made by `postgres()` has, except `connect`. *Applies to:* PostgreSQL. Code that was written for `db` of the one then also works with the other, if it sends every query in a transaction through `tx`, ends a loop over rows before the next query if `cursor` is set, and awaits every query before the connection is closed. A function for both types its parameter as `PostgresServerlessConnection<Contract>`, because `PostgresClient<Contract>` refuses a connection. *Why:* [Runtime and middleware](runtime-and-middleware.md#an-application-creates-its-client-once-and-the-client-connects-when-it-is-first-used), [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)

The address comes from Hyperdrive here, Cloudflare's service for connections to a database. For the client, platforms differ only in where the address comes from. So there is one for all, and not one for each product[^POS-65566] ([Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)). Our repository has an example with tests for Cloudflare Workers, and none for the other platforms ([Serverless Deployment Guide](../../Serverless%20Deployment%20Guide.md)).

[^POS-65566]: **POS-65566.** There must be one function that creates a serverless client for all platforms, and none for each platform. *Applies to:* PostgreSQL. All these platforms give the application a URL. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)

## `db migrate` belongs in CI or a deploy, and not in a serverless request

Migrations, which change the schema of the database, are run by `prisma db migrate`, in a process that goes on until the work is done: in CI, in a deploy or on a developer's computer.[^POS-86730] A change of the schema gains nothing from a connection that is opened for a single request. So the same applies to `prisma db init` and `prisma db update`.

[^POS-86730]: **POS-86730.** Every command that changes the schema of a database must be run in a process that goes on until the work is done, and not in a serverless request. *Applies to:* `db migrate`, `db init` and `db update`, in CI, in a deploy or on a developer's computer.

The command should connect to the database itself, and not through a service that answers queries from a cache, as Hyperdrive can.[^POS-21336] For many reads of an application, such a cache is welcome. But with an old answer about which migrations have been applied, one could be applied twice, or be left out. So the team's Worker connects through Hyperdrive, and its CI directly.

[^POS-21336]: **POS-21336.** The commands that change the schema of a database, or read or write its contract signature or its ledger, should not connect through a service that answers queries from a cache. *Applies to:* `db migrate`, also with `--dry-run`, `db init`, `db update`, `db sign`, `db verify`, `migration status` and `migration log`, wherever they run, for example not through Hyperdrive. With an old answer about which migrations have been applied, one could be applied twice or be left out. A pooler that caches nothing isn't meant, and neither are the queries of an application.

## The emitted contract is the same on every operating system and Node.js version

`prisma contract emit` writes the contract from the team's models. The result must not depend on the operating system or on the version of Node.js, so that a hash can stand for the contract wherever it was emitted.[^POS-17300] So CI gets the same file on Linux that a developer has emitted on Windows ([Data contract](data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files)). During development, a plugin for the build tool, such as Vite, can emit it after each change[^POS-67342] ([Emitting a contract](data-contract/emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit)).

[^POS-17300]: **POS-17300.** `contract emit` must give the same `contract.json` and `contract.d.ts` for the same source and config, to the byte, on every machine. *Applies to:* Every contract, with the same version of Prisma ORM, whatever the operating system and the version of Node.js. *Why:* [Data contract](data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files)
[^POS-67342]: **POS-67342.** The plugin for the build tool must emit when the development server starts and whenever the source or the config changes. *Applies to:* Every build tool with a plugin, such as Vite, and only while its development server runs: for a production build, `contract emit` is run separately. It waits briefly, so that several changes give one run. If a TypeScript source imports an installed package or a CommonJS file, a change there needs a restart, and with Vite on Bun a change in any imported file does. Without a plugin, developers run `contract emit` themselves. *Why:* [From a source to the files](data-contract/emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit)

## Prisma ORM is published only as ES modules, and CommonJS isn't supported

*ES modules* are the module format of the JavaScript standard, and *CommonJS* is the older one of Node.js. Our packages have no entry points for CommonJS,[^POS-36928] and a project that uses it isn't supported.[^POS-48942] Modern build tools work best with ES modules, and can leave out what an application doesn't use ([What a published package contains](packages-and-layering/published-packages.md)). An extension of Prisma ORM must consist purely of ES modules, too, and have no CommonJS dependencies, except the library for the database, such as `pg`.[^POS-79720]

[^POS-36928]: **POS-36928.** Prisma ORM must be published only as ES modules, without entry points for CommonJS. *Applies to:* Every published package, also of extensions. *Why:* [What a published package contains](packages-and-layering/published-packages.md#bundlers-can-tree-shake-prisma-orms-packages)
[^POS-48942]: **POS-48942.** A project that uses CommonJS isn't supported. *Applies to:* Every application whose own code is CommonJS, with `require()` or `"type": "commonjs"`. This doesn't say that such a project can't work.
[^POS-79720]: **POS-79720.** The package of an extension must contain only ES modules, and have no CommonJS dependencies. *Applies to:* Every extension, whoever publishes it. The exception is the library for the database, such as `pg`, which may be CommonJS: it is a peer dependency, and the application chooses it. *Why:* [Writing an extension](extensions/writing-an-extension.md#importing-and-registering-an-extension-has-no-side-effects)

## A TypeScript project needs `strict` and a `moduleResolution` for ES modules

TypeScript is a tool for development, so nobody has to install it for Prisma ORM.[^POS-79675] A project that does use it gets accurate types only from the oldest supported version on.[^POS-84604] Its `tsconfig.json` has to set `strict`, and a `moduleResolution` that fits ES modules, such as `bundler`.[^POS-20503]

[^POS-79675]: **POS-79675.** Nobody must have to install TypeScript to use Prisma ORM. *Applies to:* Every application. A project in JavaScript works without it.
[^POS-84604]: **POS-84604.** Prisma ORM promises accurate types only from the oldest supported version of TypeScript on. *Applies to:* Every project that uses TypeScript.
[^POS-20503]: **POS-20503.** A TypeScript project that uses Prisma ORM has to set `strict`, and a `moduleResolution` that fits ES modules. *Applies to:* The `tsconfig.json` of every such project: `bundler`, or `nodenext` or `node16` in a package with `"type": "module"`.

## Prisma ORM uses newer SQL only if the contract lists the capability

If Prisma ORM writes other SQL because of a new feature, the feature becomes a capability.[^POS-31843] In PostgreSQL 17, for example, the statement `MERGE` can return the rows that it has written, which 15 and 16 can't do. If Prisma ORM came to use this, it would do so only for a contract that lists the capability. The oldest supported version wouldn't rise, so the team of the example could stay on PostgreSQL 16.[^POS-22345]

[^POS-31843]: **POS-31843.** If Prisma ORM writes other SQL because of a new feature of a database, the feature must become a capability. *Applies to:* Every SQL database, if not every supported version has the feature. The new SQL is written only for a contract that lists the capability. A new function or data type is no capability: the target or extension that brings it registers it. What every user of a newer version gets by itself, such as a faster plan, needs none either.
[^POS-22345]: **POS-22345.** The use of a new feature of a database must not be a reason to raise the oldest supported version. *Applies to:* Every database.

For a SQL database, `db sign`, the commands that change the schema, and `db verify`, unless it is to check only the signature, read the version of the server.[^POS-24456] They refuse a database that is older than the oldest supported version, or that lacks a capability of the contract[^POS-60946][^POS-88275] ([Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)).

[^POS-24456]: **POS-24456.** Every command that signs a database, verifies it or changes its schema for a contract must read the version of the database and check the capabilities that begin with `db.`. *Applies to:* `db verify`, `db sign`, `db init`, `db update` and `db migrate`, on SQL databases. `db verify` fails if one is missing. `db migrate --dry-run` and `db verify --signature-only` don't check them. No setting turns the check off. *Why:* [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)
[^POS-60946]: **POS-60946.** A database older than the oldest supported version must always be refused. *Applies to:* `db sign`, `db init`, `db update`, `db migrate` and `db verify`, on SQL databases, whatever the contract requires. `db migrate --dry-run` and `db verify --signature-only` don't check the version, and neither does a client. *Why:* [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)
[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Applies to:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Running a migration](migrations/running.md#before-the-first-operation)

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 248: PostgreSQL floor lowered to 15](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)

**Pages of other subjects that concern this one**

- [ADR 222: Version support policy](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) (Versions and support): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.

**Pages that aren't binding**

- [TypeScript module settings for Prisma 8 projects](../../reference/typescript-module-settings.md): Which `tsconfig.json` settings a project with Prisma 8 needs, which ones fit a bundler, plain Node or an existing CommonJS project, and what `prisma orm init` writes or leaves alone in `tsconfig.json`, `package.json` and `db.ts`.

<!-- recall:end -->
