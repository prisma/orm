---
type: Purpose
title: "Vision"
description: "Where Prisma ORM is going, in two parts. The values are what every design has to weigh: for example, nothing in the core that an extension can provide, code that is explicit and never magical, and one interface that is familiar across databases. The durable themes are where the maintainers invest: databases in their order, the contract, queries, migrations, extensions, agents, tools and the way from Prisma 7."
x-belongs-to: "/design/purpose.md"
---

# Vision

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Purpose](../purpose.md). <!-- recall -->

This page says where Prisma 8 is going, in two parts. **Values** do not change. **Durable themes** are the parts of the product the maintainers invest in across many releases. [Project intent](../purpose.md) says who Prisma 8 is for and what not to assume. Before you judge a feature request or a pull request, or propose a feature, read the project intent and the page [Declined features](../subjects/declined-features.md) too, and then judge it by [direction fit](../../oss/pr-triage.md#step-5--direction-fit).

## Values

- "we will not build in the core features which can be built in extension/user space." (Will Madden, 2026-10-22)
- "The framework fundamentally knows nothing about any database, query language, or schema format" ([Prisma ORM Manifesto, principle 1](https://www.prisma.io/blog/prisma-orm-manifesto-2026#1-prisma-orm-is-an-open-framework-and-an-open-ecosystem))
- "It shows what it will do before it does it, checks its own work afterwards, and asks before it destroys anything." ([principle 2](https://www.prisma.io/blog/prisma-orm-manifesto-2026#2-database-tools-must-be-safe-to-delegate))
- "High-level abstractions must have escape hatches." ([principle 3](https://www.prisma.io/blog/prisma-orm-manifesto-2026#3-developer-experience-must-be-exceptional))
- "Code must be explicit and unambiguous, never magical." ([principle 3](https://www.prisma.io/blog/prisma-orm-manifesto-2026#3-developer-experience-must-be-exceptional))
- "Prisma ORM must run wherever your JavaScript runs, and work with the frameworks and build tools you already use, today and as they change." ([principle 4](https://www.prisma.io/blog/prisma-orm-manifesto-2026#4-prisma-orm-must-fit-the-modern-javascript-landscape))
- "Prisma’s hosted products are built on the same foundation as every other extension, with the same access and no more" ([principle 5](https://www.prisma.io/blog/prisma-orm-manifesto-2026#5-we-are-stewards-not-gatekeepers))
- **Familiar with one database, fluent in another.** We aim to give users a symmetrical interface across all our database targets. PostgreSQL is the reference implementation. Other targets follow its patterns and aim to support its full feature set, except where the database itself prevents it, or where another way is more idiomatic there.

How the system is built is in the [guiding principles](../../Architecture%20Overview.md#guiding-principles) of the Architecture Overview.

## Durable themes

- **Databases, in order.** Will Madden, 2026-10-22: "postgres GA. mongo GA / SQLite GA / mysql GA. then we see. everything else we expect to be built in user/extension space"
- **The data contract.** One contract, written in PSL or TypeScript, says what exists and what is allowed, and every other part works from it.
- **Querying.** The query builder, the ORM client on top of it, and raw SQL all work from the same contract.
- **Migrations.** Each change is planned from one contract to the next, checked before and after it runs, and needs approval when it destroys data.
- **Extensions.** Anyone can add a database, a tool or a library through the same public interface the core team uses.
- **Agents.** Agents are first-class users: the packages ship skills for them, and the tools give output they can act on.
- **The runtime and middleware.** Behaviour around queries, such as logging, caching and tracing, is written as middleware.
- **The CLI, the editor and tools.** The maintainers build and maintain the `prisma` CLI and the VS Code extension.
- **The upgrade path from Prisma 7.** An application moves from Prisma 7 to Prisma 8 one step at a time.
