---
type: Principles
title: "Principles"
description: "What every design in every part of Prisma ORM has to weigh, and can achieve more or less. For example: the core stays small, and the code for one database stands outside it. A rule that a design either keeps or breaks belongs to the page of its subject."
x-belongs-to: /README.md
---

# Principles

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

If the documents don't settle a choice, lean the way that these principles point. They come from the [values](00-purpose/vision.md#values) in the vision and the [guiding principles](../Architecture%20Overview.md#guiding-principles) in the Architecture Overview, which have the full wording.

- **Keep the core small.** What an extension or the application can provide isn't built into the core. What is specific to one database stands in the code for that database ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)). This rules out, for example, validation rules on models ([ADR 293](../architecture%20docs/adrs/ADR%20293%20-%20Validations%2C%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).
- **Work from the contract.** Every part reads the same `contract.json`, which contains only data and no code ([ADR 006](../architecture%20docs/adrs/ADR%20006%20-%20Dual%20Authoring%20Modes.md), [ADR 096](../architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md)).
- **Be explicit.** Prisma ORM sends no hidden extra queries, and doesn't guess. For example, a call of the query builder becomes exactly one statement ([ADR 003](../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)), and two tables that look alike are never taken for a rename ([ADR 264](../architecture%20docs/adrs/ADR%20264%20-%20A%20model%20names%20its%20storage%20verbatim%2C%20and%20a%20rename%20is%20an%20operation.md)).
- **Compose, don't configure.** New behaviour comes from extensions ([ADR 112](../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)) and middleware ([ADR 271](../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)), and not from global switches.
- **Use the words of the application.** An API speaks of models, fields and relations. Tables, columns and indexes are available, but come second. So a contract keeps the two apart ([ADR 172](../architecture%20docs/adrs/ADR%20172%20-%20Contract%20domain-storage%20separation.md)).
- **Make every database feel familiar.** Whoever knows Prisma ORM on one database finds the same interface on another. PostgreSQL is the reference, and another database departs from it only where that database prevents it, or where another way is more idiomatic there.
- **Leave a way out of every abstraction.** Users can write a whole statement in SQL, for example ([ADR 247](../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)).
- **Say what is wrong before anything runs.** For example, `migration check` finds out without a database whether the migration files agree with each other ([ADR 364](../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).
- **Be safe to delegate to.** Prisma ORM shows what it will do, checks its own work afterwards, and asks before it destroys anything.
- **Advise only what the user can do.** A warning that its reader can't act on teaches them to ignore the warnings that matter.
- **Run wherever the user's JavaScript runs,** with the frameworks and build tools that they already use.
- **Give Prisma's own products no advantage.** They are built on the same foundation as every other extension, with the same access. For example, a preflight service of the Prisma platform uses the same capability as any other ([ADR 365](../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 005: Thin Core, Fat Targets](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md): The core holds contracts, plans, the lifecycle and verification, and no behaviour of one database. What is specific to a database stands in its target and adapter, behind interfaces. Query code asks which capabilities the contract requires, and never which database it runs on. Targets and drivers declare capabilities, adapters don't. Its package names and list of hooks are out of date.

<!-- recall:end -->
