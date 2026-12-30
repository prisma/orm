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

This is an aim for the design: nothing in Prisma ORM should tie an application to one platform.[^POS-73766] It doesn't follow that we support every platform and version, so this page begins with the runtimes and versions that we support. Then it explains how Prisma ORM is designed to run on different platforms, and what it needs from a project. The oldest supported versions of Node.js, TypeScript and the databases are listed in the user documentation, under [Supported versions](https://www.prisma.io/docs/orm/supported-versions).

## Node.js is the primary runtime, Bun is best effort, and Deno isn't supported

Node.js, Bun and Deno are *JavaScript runtimes*, programs that run JavaScript outside of a browser. This section is about these three only. What Prisma ORM has for serverless platforms is explained [below](#the-serverless-client-for-postgresql-opens-a-connection-for-each-request).

- **Node.js** is the primary supported runtime.[^POS-91606]
- **Bun** is supported on a best-effort basis. If a fault occurs only there, we ask for a report with the version of Bun.[^POS-28420]
- **Deno** isn't supported. Faults that are specific to Deno won't be corrected.[^POS-80985] Some commands of Prisma ORM, such as `prisma orm init`, also fail there. [ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) records the reason, as of December 2026: the Deno team ends its development of the runtime. It still gets fixes for one more year, but to support it for that one year, we would have to add it to our tests and keep code for it, and no maintainer has committed to it after that.

## We add support for an older version of Node.js or a database only if users need it

What we declare as supported must never go beyond what our tests cover.[^POS-78155] So from release 8.0 of Prisma ORM on, the tests keep running against each oldest supported version until it rises.[^POS-55354] Anything older is untested and unsupported.[^POS-96269] [ADR 222](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) also lists where the tests don't meet this rule yet, for example for Bun.

As a rule, we start with the latest stable release that our tests run against.[^POS-68234] Only a concrete need of users is a reason to support an older one.[^POS-15581] Adding an older version breaks nobody's application, while dropping one forces users to upgrade. So from release 8.0 on, the oldest supported version rises only in a new major version of Prisma ORM, or once the maker of that version, such as the PostgreSQL project, no longer supports it.[^POS-35896] We promise this to users for Node.js, TypeScript and databases, and keep to the same rule for Bun. The promise doesn't cover packages below the level Generally Available ([Versions and support](../../oss/versioning.md#maturity-levels)).

For PostgreSQL, we first chose version 17, because we believed that our tests ran against it. In fact, they ran on 15. Prisma ORM also needed nothing newer, and users who come from Prisma 7 with version 15 or 16 would have been left out. So the oldest supported version is now 15.[^POS-15262] It isn't lower, because we test nothing older ([ADR 248](../../architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)).

## An application loads Prisma ORM as plain JavaScript, without a native binary

A *native binary* is a program or library that was compiled for one operating system and one type of processor. Prisma 6 had one, written in Rust. It was hard to bundle with an application, and difficult to run in serverless and edge environments. Prisma 8 is written in TypeScript, and an application loads it as JavaScript.[^POS-73028] This makes it possible for its code to run inside a framework, in serverless and edge environments, in a mobile app and in the browser.

Prisma ORM generates no client code either.[^POS-24901] Its *client*, the object with which an application runs its queries, works from the *[contract](../glossary.md#contract)*, a file that describes the data that the application needs ([Data contract](data-contract.md#queries-take-their-types-from-the-contract-without-generated-client-code)).

Some platforms lack a part of JavaScript itself, such as `Temporal`, its newer types for dates and times. The types that a team gets by default need nothing of this kind:[^POS-14000] a moment in time is read as JavaScript's `Date` object, and a calendar date as text. An application needs `Temporal` only if its team chooses a type that is read as a `Temporal` value ([Types and values](types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)).

## The driver connects to the database, and declares the connection's capabilities

The *[driver](../glossary.md#driver)* is the part of Prisma ORM that connects to the database and sends the statements.[^POS-25855] It works behind the client, and uses a library such as `pg` for PostgreSQL. It also has to deal with the limits of a connection. If a proxy refuses large messages, for example, the driver can compress them, send them in parts, or report an error.[^POS-16326]

What a connection can do may differ, too. Prisma ORM calls a feature that not every database or connection has a *[capability](../glossary.md#capability)*. The contract lists those that the application requires. Some must be provided by the database, and others by the connection, such as a transaction that stays open over several statements. The *[target](../glossary.md#target)*, which is Prisma ORM's support for one database, declares what each version of the database provides, and the driver what its connection provides ([Capabilities](databases/capabilities.md)).[^POS-74677]

So an application can change its driver and keep its contract, as long as the new one provides what the contract requires of a connection.[^POS-97604] The design leaves room even for a driver that sends each query over HTTP[^POS-57191] ([Databases](databases.md#an-application-usually-imports-its-database-target-through-a-facade-such-as-prismaorm-mysql)).

Code that sends no query needs no driver, for example code in the browser that shows the values of an enum from the contract.[^POS-32319] For this, the package for PostgreSQL has the entry point `@prisma/orm-postgres/static`, which doesn't load the driver.

## The serverless client for PostgreSQL opens a connection for each request

Suppose that a web application runs on a server with Node.js, and stores its users in PostgreSQL 16. One of its pages lists the users of a country. Its team now wants to move this page to Cloudflare Workers, a serverless platform.

A server runs for a long time, so its client keeps a pool of connections, which gives each query a free one. Cloudflare Workers, AWS Lambda and Vercel functions can discard an application between two requests, or let it wait idle. A connection that was kept from an earlier request may then be closed without the application knowing it. If requests that run at the same time share a single connection, the queries of one also wait for those of another, or even run inside its transaction.

The *serverless client* is made for such platforms. It uses the same driver as the client on the server, but holds no connection itself.[^POS-56561][^POS-69634] Where the process is kept running, as with some Vercel functions, an application uses the ordinary client.[^POS-63985] This is how the team lists the users in the Worker:

```ts
import postgresServerless from '@prisma/orm-postgres/serverless';

const postgres = postgresServerless({ contract });

// in each request that sends a query:
await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
const users = await db.orm.public.User.where({ country }).all();
```

`connect` opens the connection, and `await using` closes it when the function ends. The contract and the query stay as they were on the server.[^POS-90064] The client is another one, and the request opens the connection.

The address comes from Hyperdrive here, Cloudflare's service for connections to a database. For the client, platforms differ only in where the address comes from. So there is one for all, and not one for each product[^POS-65566] ([Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)). Our repository has an example with tests for Cloudflare Workers, and none for the other platforms ([Serverless Deployment Guide](../../Serverless%20Deployment%20Guide.md)).

## `db migrate` belongs in CI or a deploy, and not in a serverless request

Migrations, which change the schema of the database, are run by `prisma db migrate`, in a process that goes on until the work is done: in CI, in a deploy or on a developer's computer.[^POS-86730] A change of the schema gains nothing from a connection that is opened for a single request.

The command should connect to the database itself, and not through a service that answers queries from a cache, as Hyperdrive can.[^POS-21336] For many reads of an application, such a cache is welcome. But with an old answer about which migrations have been applied, one could be applied twice, or be left out. So the team's Worker connects through Hyperdrive, and its CI directly.

## The emitted contract is the same on every operating system and Node.js version

`prisma contract emit` writes the contract from the team's models. The result must not depend on the operating system or on the version of Node.js, so that a hash can stand for the contract wherever it was emitted.[^POS-17300] So CI gets the same file on Linux that a developer has emitted on Windows ([Data contract](data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files)). During development, a plugin for the build tool, such as Vite, can emit it after each change[^POS-67342] ([Emitting a contract](data-contract/emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit)).

## Prisma ORM is published only as ES modules, and CommonJS isn't supported

*ES modules* are the module format of the JavaScript standard, and *CommonJS* is the older one of Node.js. Our packages have no entry points for CommonJS, and a project that uses it isn't supported.[^POS-36928] Modern build tools work best with ES modules, and can leave out what an application doesn't use ([What a published package contains](packages-and-layering/published-packages.md)). An extension of Prisma ORM must consist purely of ES modules, too, and have no CommonJS dependencies.[^POS-83583]

## A TypeScript project needs `strict` and a `moduleResolution` for ES modules

TypeScript is a tool for development, so nobody has to install it for Prisma ORM.[^POS-79675] A project that does use it gets accurate types only from the oldest supported version on.[^POS-84604] Its `tsconfig.json` has to set `strict`, and a `moduleResolution` that fits ES modules, such as `bundler`.[^POS-20503]

## Prisma ORM uses newer SQL only if the contract lists the capability

If Prisma ORM writes other SQL because of a new feature, the feature becomes a capability.[^POS-31843] In PostgreSQL 17, for example, the statement `MERGE` can return the rows that it has written, which 15 and 16 can't do. If Prisma ORM came to use this, it would do so only for a contract that lists the capability. The oldest supported version wouldn't rise, so the team of the example could stay on PostgreSQL 16.[^POS-22345]

For a SQL database, `db sign`, the commands that change the schema, and `db verify`, unless it is to check only the signature, read the version of the server.[^POS-24456] They refuse a database that is older than the oldest supported version, or that lacks a capability of the contract[^POS-60946][^POS-88275] ([Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)).
