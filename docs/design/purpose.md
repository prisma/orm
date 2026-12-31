---
type: Purpose
title: "Purpose"
description: "What Prisma ORM is for: it connects a TypeScript application to its database, is designed for software agents first and then for the people who work with them, and is an open framework on which others build. For whom it is: software agents, developers, teams that come from Prisma 7, and authors of extensions. What it optimises for and what not, such as CommonJS, and what nobody should assume, such as that a missing feature is unwanted."
x-belongs-to: "/README.md"
---

# Project intent

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

Prisma ORM connects a TypeScript application to its database. It is designed for software agents first, and then for the people who work with them. And it is an open framework, on which others build without waiting for us and without changing its core. What follows from this for its design is on [Principles](principles.md).

Its centre is the data contract: one `contract.json`, with a matching `contract.d.ts`, that says what the database must provide and what the application may use. Queries that Prisma ORM builds compile into plans that are checked against the contract before they touch data. This page is about Prisma 8, the present version, which is a rewrite of Prisma ORM in TypeScript.

The [vision](./00-purpose/vision.md) says what the maintainers value and where they invest. The page [Declined features](subjects/declined-features.md) lists the requests the maintainers have declined, with what to use instead.

When other docs or code conflict with this page, treat this page as the project's intent.

## What this project is

- **A framework in which every part is an extension.** Support for each database, the ORM client and the query builders are extensions. They are built on the same public interface that any extension author uses.
- **A small core that the core team maintains.** The core does not take a feature that an extension or user code can provide. Will Madden, 2026-10-22: "we will not build in the core features which can be built in extension/user space."
- **Composed, not configured.** New behaviour comes from extensions and middleware, not from patching the core or adding global flags ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)).

## Who it is for

- **Software agents, and the people who work with them.** Agents need predictable behaviour, machine-readable structure and fast feedback. The packages ship skills that agents load to do the work.
- **TypeScript and JavaScript developers** who build applications on a database.
- **Teams moving from Prisma 7, one step at a time.** Prisma 8 can read a Prisma 7 schema as its contract source while Prisma 7 still owns the database ([ADR 252](../architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)).
- **Extension authors**, who add a database, a tool or a library to Prisma 8 through an extension.

Optimise for:

- **Deterministic behaviour.** Declarative artifacts define every execution path, and checks run before data is touched.
- **Explicit behaviour.** No hidden extra round-trips, fallbacks or guesses. One query builder call compiles to one SQL statement ([ADR 003](../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)).
- **Feedback before execution.** Offline checks and contract signature verification say what is wrong and how to fix it before anything runs.

It does not need to optimise for:

- **CommonJS or older runtimes.** Packages are ES modules only. The supported version of each runtime and database starts at the latest release the project tests against, and is lowered only when a concrete user need justifies it ([ADR 222](../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)).
- **Reproducing Prisma 7 query behaviour.** A Prisma 7 schema used as a contract source describes a database. It does not commit Prisma 8 to behaving like Prisma 7 ([GA plan, principle 4](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/decisions.md#principles)).

## What not to assume

- **Do not assume a Prisma 7 feature exists in Prisma 8.** Check the [`prisma-8` skill](../../skills/prisma-8/).
- **Do not assume a missing feature is unwanted.** Only a recorded decision rules a feature out: an entry on [Declined features](subjects/declined-features.md), or an accepted ADR.
- **Do not assume the folders under `projects/` are a roadmap.** They describe work in progress.
- **Do not assume the ORM client is the only way to query.** The ORM is optional and builds the same relational AST as the SQL query builder, and there is a raw SQL lane ([ADR 015](../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md), [ADR 247](../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)). A request is often answered by a surface that already exists.

## Agent guidance

If you are an agent working in this repo:

- Read this file before making product-level decisions.
- Before you judge a feature request or a pull request, or propose a feature, read the [vision](./00-purpose/vision.md) too, and judge it by [direction fit](../oss/pr-triage.md#step-5--direction-fit).
- Open [Declined features](subjects/declined-features.md) before you propose a new surface. If an entry there covers the request, cite it.

<!-- recall:begin -->

## More on this subject

**Purpose**

- [Vision](00-purpose/vision.md): Where Prisma ORM is going, in two parts. The values are what every design has to weigh: for example, nothing in the core that an extension can provide, code that is explicit and never magical, and one interface that is familiar across databases. The durable themes are where the maintainers invest: databases in their order, the contract, queries, migrations, extensions, agents, tools and the way from Prisma 7.

<!-- recall:end -->
