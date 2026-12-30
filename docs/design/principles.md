---
type: Principles
title: "Principles"
description: "The guiding principles of Prisma ORM, whole and with their reasons: contract-first, plans are the product, thin core and fat targets, the framework provides affordances, explicit over implicit, advice that the user can follow, and the others. They apply to every part, and also decide what no rule mentions. What they mean for one part belongs to the page of its subject."
x-belongs-to: /README.md
---

# Principles

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [The documents of Prisma ORM](../README.md). <!-- recall -->

These principles say how Prisma ORM is built, what its users can rely on, and why. They apply to every part, so they also decide a case that no rule mentions: if the documents don't settle a choice, lean the way that these principles point. Some contain a rule that every design has to keep, such as that the framework never branches on which database it runs on.

What the architecture is for stands in the [Overview](overview.md#what-the-architecture-is-for), and where Prisma ORM is going in the [vision](00-purpose/vision.md). The page of each [subject](overview.md#more-on-this-subject) says what the principles mean for its part. The [glossary](glossary.md) defines the terms. A few recur here: the *contract* says what exists in an application's database, and what the application requires of it. A *family* is a kind of database, such as SQL, a *target* is the support for one database, such as PostgreSQL, and its *adapter* translates queries into what that database understands. An *extension pack* is a package that adds features, such as pgvector. In a wider sense, every part that is built on the public interface is an *extension*, also a target ([Extensions](subjects/extensions.md)).

## How Prisma ORM is built

### Contract-first

The contract is the center of gravity. A single canonical `contract.json` defines what exists, what's allowed, and what's expected. Both planes ingest the same deterministic data: the *control plane*, which changes databases, and the *execution plane*, which runs queries. The control plane verifies two hashes of the contract, the *storage hash* and the *profile hash* of the capabilities that it requires, against the *contract signature*, the record in the database of the contract that it matches, before acting. The runtime compares the storage hash, and the profile hash when the contract has one, once, on its first use of the database, and warns on a difference. Contracts carry no executable logic; they are data that gates execution ([ADR 006](../architecture%20docs/adrs/ADR%20006%20-%20Dual%20Authoring%20Modes.md), [ADR 010](../architecture%20docs/adrs/ADR%20010%20-%20Canonicalization%20Rules.md), [ADR 021](../architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md), [ADR 096](../architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md)).

This rules out, for example, a contract with a function in it, and a tool that runs the application's code to learn what its database looks like. If two parts need the same fact about the database, it belongs in the contract.

### Plans are the product

We don't execute intent directly; we compile it into immutable plans. Every query plan lowers to one statement for predictability, and every migration is a contract→contract edge, a step from one contract to the next, with verifiable pre- and postconditions. Plans are hashable, auditable, and portable across environments ([ADR 001](../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md), [ADR 002](../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md), [ADR 003](../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md), [ADR 011](../architecture%20docs/adrs/ADR%20011%20-%20Unified%20Plan%20Model.md)).

"Plan" has a wide sense here: whatever is compiled before it runs. For a query, this is the [plan](glossary.md#plan) in the narrower sense of the glossary, and for a change of the schema, it is the [migration](glossary.md#migration-noun). In both cases, somebody can look at what will run before it runs, and what runs is what they have seen.

### Thin core, fat targets

Keep the core small and stable: contracts, the plan model, the runtime lifecycle, and policy surfaces. Targets, adapters and extension packs carry dialect logic. The framework fundamentally knows nothing about any database, query language, or schema format, which means the language in which a contract is written. What can be built in an extension or in user space isn't built into the core, which rules out, for example, validation rules on models ([ADR 293](../architecture%20docs/adrs/ADR%20293%20-%20Validations%2C%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).

A contract lists the *capabilities* it requires, such as `db.returning`: features that not every database or connection provides. Signing a database checks that its version provides the contract's `db.` capabilities, and the client checks its connection against the contract's `conn.` capabilities. So behavior that differs by database is explicit and swappable without touching core ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md), [ADR 112](../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md), [ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

### The framework provides affordances; targets implement specifics

The framework's job is to encode behavior as *affordances*: interfaces, abstract base classes, shape constraints, and service interfaces that others implement. Targets fill in *specifics*: rendering, dialect quirks, native types, target-only kinds. A target author who reaches for an affordance falls into the framework's intended shape by construction. The framework never branches on target identity, never carries target-shape fields on framework types, and never implements behavior the target should implement.

For example, the code that all databases share needs a cast. PostgreSQL writes `expr::type`, and SQLite `CAST(expr AS type)`. The framework defines an interface through which the target answers, and each target implements it. A check such as `if (target === 'postgres')` in the framework is wrong, also if it is short, because the next target would have to be added there.

Two structures make this principle real. The nodes of a contract, of a schema and of a migration are built on three levels: a framework interface, an abstract base of the family, and concrete classes of the target. And a target or an extension contributes kinds of entities that the framework doesn't know ([Data Contract](../architecture%20docs/subsystems/1.%20Data%20Contract.md#in-memory-representation-polymorphic-ir-class-hierarchy), [ADR 185](../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md), [ADR 225](../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).

### Familiar with one target, fluent in another

This one is for people who build on Prisma ORM. Because every target consumes the same framework affordances, a developer fluent in one target reads any other target the same way. Learning the second target is learning its *specifics*, not a new architecture: the interface that verifies a schema has the same shape for SQL and MongoDB, a `contract.json` is read in the same way, and the mental model of a namespace carries over even though the underlying object differs (a PostgreSQL `schema`, a MySQL `database`, a MongoDB `db`). The framework's affordances produce a common form; the targets fill in their content. This is what makes ecosystem extensibility scale: a target from somebody else, such as one for CockroachDB that extends PostgreSQL's, or one for MongoDB Atlas that extends MongoDB's, inherits the form without inventing a new architecture.

### Modular, composable packages

All packages are modular and composable with strict tree-shakability: only imported components end up in the bundle. Exports are curated and side-effect free, with named, per-module entry points. We ship ESM-compatible packages and TypeScript source to maximize modern bundler support and developer experience.

### Compose, don't configure

Behavior comes from adapters, extension packs, and middleware, not from global flags or magic modes. The ORM is optional and builds the same relational tree as the query builder does ([ADR 015](../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md); [ADR 164](../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md) says how it runs a call). Packs contribute codecs, functions, and operations without changing core implementation ([ADR 112](../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)), and middleware observes and intercepts what the runtime does ([ADR 271](../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)).

## What users can rely on

### Domain-first surfaces

User-facing APIs speak in application-domain terms, which are models, fields, relations and identity, and not in storage terms. Database-specific details, such as table names, column types, index configurations and the names of foreign key constraints, are available but secondary: they appear in explicit overlay stages or target-specific packs, rather than being interleaved with domain intent. This keeps contracts readable as domain documentation and portable across targets ([ADR 172](../architecture%20docs/adrs/ADR%20172%20-%20Contract%20domain-storage%20separation.md), [ADR 178](../architecture%20docs/adrs/ADR%20178%20-%20Value%20objects%20in%20the%20contract.md)).

### Explicit over implicit

Code must be explicit and unambiguous, never magical. There are no hidden multi round-trips, fallbacks, or adapter heuristics in a lane, such as the query builder or raw SQL: each plan is one statement. Strategies are chosen explicitly via hints, annotations, and capability checks. And Prisma doesn't guess: two tables that look alike are never taken for a rename ([ADR 264](../architecture%20docs/adrs/ADR%20264%20-%20A%20model%20names%20its%20storage%20verbatim%2C%20and%20a%20rename%20is%20an%20operation.md)).

The ORM client's own calls may run several statements, such as a write that touches several tables, or one query per relation when the contract lacks the capabilities for loading related rows in the same query ([ADR 164](../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)). Outside the ORM client's own calls, multi-step behavior is expressed as explicit pipelines or transactions ([ADR 003](../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)).

So the two are bound differently. A lane may never add a round trip. The ORM client may, but it isn't free to guess either: which strategy it takes follows from the contract alone, so the same call on the same contract always runs the same kind of statements, and middleware sees each of them.

### Familiar with one database, fluent in another

This one is for people who use Prisma ORM. We aim to give them a symmetrical interface across all our database targets. PostgreSQL is the reference implementation. Other targets follow its patterns and aim to support its full feature set, except where the database itself prevents it, or where another way is more idiomatic there. The aim is a symmetrical interface, not an identical one.

### Escape hatches

High-level abstractions must have escape hatches. For example, somebody whose query the builder can't express writes the whole statement in SQL, and it still runs through the same runtime and middleware ([ADR 247](../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)).

### Feedback before execution

A fault should be found at the earliest step that can detect it. Fast, targeted feedback comes at authoring, planning, and execution time. Offline artifact checks in CI and contract signature checks catch risks early and explain what to fix. For example, `migration check` finds out without a database whether the migration files agree with each other ([ADR 364](../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)). The runtime's contract signature check only warns; `prisma db verify` in the deploy is what stops on a mismatch ([ADR 021](../architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md), [ADR 333](../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)).

### Safe to delegate to

Prisma ORM shows what it will do before it does it, checks its own work afterwards, and asks before it destroys anything. This is what lets people and agents hand work to it.

The answer can be given beforehand. A migration carries the consent that was given when it was planned, and somebody can record in a database that losses are permitted there. Then no command asks a second time ([ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)). Prisma never plans a loss to which nobody has agreed. One that somebody writes into a migration by hand runs, unless the database forbids losses.

### Advice the user can follow

If a warning advises something, the user who sees it must be able to do it. Prisma gives no warning whose advice the user it reaches can't follow. Nothing they do would make it go away, and it teaches them to ignore the warnings that matter.

This limits advice, and not information. An error is still reported. So is a fault the user can deal with in another way: the warning then names that way. Prisma also still says what it left out or could not check, because the user would otherwise take the result for complete. A warning that only states a fact and advises nothing, such as a difference in an object that Prisma only observes and doesn't manage, is still given ([ADR 224](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)).

### It runs wherever JavaScript runs

Prisma ORM must run wherever its user's JavaScript runs, and work with the frameworks and build tools they already use, today and as they change.

So a design that works only with one runtime, framework or bundler needs a way for the others. Which runtimes and versions are supported today is in [Supported platforms](subjects/supported-platforms.md).

### No advantage for Prisma's own products

Prisma's hosted products are built on the same foundation as every other extension, with the same access and no more. For example, a preflight service of the Prisma platform uses the same capability as any other ([ADR 365](../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 005: Thin Core, Fat Targets](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md): The core holds contracts, plans, the lifecycle and verification, and no behaviour of one database. What is specific to a database stands in its target and adapter, behind interfaces. Query code asks which capabilities the contract requires, and never which database it runs on. Targets and drivers declare capabilities, adapters don't. Its package names and list of hooks are out of date.

<!-- recall:end -->
