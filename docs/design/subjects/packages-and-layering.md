---
type: Subject Page
title: "Packages and layering"
description: "How the code of Prisma ORM is divided into internal packages, which of them may import from which and why, how a check compares the imports with these rules, and which packages are published on npm, for whom, with which names and versions. For example: the code for commands and the code that runs queries never import from each other. What target, adapter and driver do belongs to \"Databases\", and how somebody writes an extension to \"Extensions\"."
x-presents: [POS-81935]
x-belongs-to: /design/overview.md
---

# Packages and layering

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The code of Prisma ORM is divided into many small *internal packages*. Three things decide from where the code in one of them may import:

- Its *domain* says which databases the code is for.[^POS-63568] The *framework* serves all databases, a *[family](../glossary.md#family)* serves those with one data model, such as SQL, and a *[target](../glossary.md#target)* is the support for a single one. *[Extensions](../glossary.md#extension)* are optional, and are built on top of these.
- Its *layer* says what the code is responsible for within the framework or a family, such as running queries.[^POS-83611] The layers are ordered from the inside to the outside, and code imports only inwards or within its own layer.[^POS-54834]
- Its *[plane](../glossary.md#plane)* says whether the code belongs to commands such as `db migrate`, to the running application, or to both.[^POS-29810]

[^POS-63568]: **POS-63568.** The domain of code must say which databases it is for: all, those of one family, or a single one. *Applies to:* All code under `packages/`. What is optional and built on top of the others is in the extensions domain, whatever it knows about databases. Code that several targets share is in the targets domain. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#where-the-code-of-prisma-orm-stands)
[^POS-83611]: **POS-83611.** The layer of code must say what the code is responsible for within the framework or a family. *Applies to:* Code in the framework and in the families. Targets and extensions have no order of layers.
[^POS-54834]: **POS-54834.** Code may import only from its own layer and from layers further in. *Applies to:* Code within the framework and within a family. Code in a family may also import from the framework.
[^POS-29810]: **POS-29810.** The plane of code must say whether the code belongs to commands, to the running application, or to both. *Applies to:* All code under `packages/`. The control plane has the code for commands, which emit a contract, and plan and run migrations. The execution plane builds and runs queries in the application. The shared plane has what both need. `architecture.config.json` calls the first two `migration` and `runtime`.

An import has to be allowed by all three.[^POS-71404] So the code for SQL databases uses none of the code for MongoDB, and a change for one of them can't break the other, unless it is made in the framework or in the code that several targets share.[^POS-46731]

[^POS-71404]: **POS-71404.** An import must be allowed by the domain, the layer and the plane of the code. *Applies to:* All code under `packages/`. Examples, integration tests and scripts are excepted.
[^POS-46731]: **POS-46731.** A family may import only from the framework, and never from another family, a target or an extension. *Applies to:* Every family, so that a change for the one can't break the other. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#the-folders-are-numbered-and-code-imports-from-folders-with-a-lower-number)

On npm, there are far fewer packages, and most of these *published packages* are put together from internal ones. An application imports from one for its database, such as `@prisma/orm-postgres`.[^POS-46241] Whoever writes an extension builds on others, which contain the framework, a family or a target.

[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Applies to:* Every database, for example `@prisma/orm-mysql`. *Why:* [Databases: An application usually imports its database target through a facade such as `@prisma/orm-mysql`](databases.md#an-application-usually-imports-its-database-target-through-a-facade-such-as-prismaorm-mysql), [Databases: A new database needs a new target, and sometimes a new family](databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family)

One small feature shows how all this works together: row locks on PostgreSQL. Suppose that a shop has one unit of a product left, and two customers buy it at the same moment. Both transactions could read that there is one, and both would sell it. If both read the product with `forUpdate()`, the first one locks the row, and the second waits until the first has ended. It then reads that none is left:

```ts
const product = await tx.orm.public.Product.where({ id: productId }).forUpdate().first();
```

In SQL, this adds the clause `FOR UPDATE` to the `SELECT`. A query first becomes a *[plan](../glossary.md#plan)*, a value that describes one statement, and the *[adapter](../glossary.md#adapter)* for the database writes the SQL from it ([Queries](queries.md)). The code for `forUpdate()` stands in five internal packages. The first half of this page explains why, and the second half in which published packages an application or an extension finds it.

## Code belongs to a domain: the framework, a family, the targets or the extensions

Prisma ORM has four kinds of domains, and two questions tell them apart. The first is what the code knows about databases:

- **The framework** knows no database and no query language.[^POS-87494] It has what serves all of them, for example the calls of middleware while a query runs, and the commands.
- **A family** knows one data model and one query language.[^POS-17958] There is one for SQL and one for MongoDB.
- **The targets domain** has the support for each single database:[^POS-16708] the *target descriptor*, which describes the database, the adapter, which writes statements in its language, and the driver, which connects to it ([Databases](databases.md)).

[^POS-87494]: **POS-87494.** The framework must know no database and no query language, and have only what serves all of them. *Applies to:* All code in `packages/1-framework`. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release.
[^POS-17958]: **POS-17958.** A family must know only one data model and one query language, and no single database. *Applies to:* Every family, such as SQL and MongoDB.
[^POS-16708]: **POS-16708.** What is specific to one database must be in the targets domain. *Applies to:* The target descriptor, the adapter and the driver of every database. An extension can work with a single database, too, but is optional.

The second question is whether the code is optional. **The extensions domain** has what is built on top of the others, and what they work without, whatever it knows about databases.[^POS-98149] The package for pgvector stands here, which adds vector search to PostgreSQL. So does the ORM client for SQL databases, because an application can use the query builder alone[^POS-35435][^POS-89531] ([ADR 015](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)).

[^POS-98149]: **POS-98149.** What is optional and built on top of the framework, the families and the targets must be in the extensions domain, and the others must work without it. *Applies to:* Every optional part, whatever it knows about databases, such as the package for pgvector. The facades of SQL databases still contain the ORM client.
[^POS-35435]: **POS-35435.** An application must be able to query without using the ORM client. *Applies to:* Every application on a SQL database, with the query builder or raw SQL. The facade contains the ORM client all the same. *Why:* [Queries](queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns)
[^POS-89531]: **POS-89531.** The ORM client must be an internal package of its own above the SQL family, and nothing in the family may depend on it. *Applies to:* The ORM client for SQL databases. *Why:* [The ORM client](queries/orm-client.md#the-orm-client)

The framework imports from none of the others.[^POS-25005] A family imports only from the framework, and never from another family.[^POS-46731] Targets import from the framework and from families, and extensions from every domain[^POS-10044] ([ADR 140](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)):

[^POS-25005]: **POS-25005.** The framework must not import from any other domain. *Applies to:* All code in `packages/1-framework`.
[^POS-10044]: **POS-10044.** Targets may import only from the framework, the families and their own domain, and extensions from every domain. *Applies to:* Every target and every extension. Within the targets domain, a package may import the code that several targets share, and packages of its own database with a lower number. In Prisma's repository, only MariaDB's packages may import those of another database, MySQL. A target from somebody else may build on another target of its family. The facades of SQL databases also contain the ORM client, which belongs to the extensions domain. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#the-folders-are-numbered-and-code-imports-from-folders-with-a-lower-number)

```mermaid
flowchart RL
  E["Extensions"] --> T["Targets"] --> F["Families: SQL, MongoDB"] --> W["Framework"]
```

The diagram leaves out the direct imports from extensions to families and the framework, and from targets to the framework.

This is how the five parts of row locks are divided. A *[capability](../glossary.md#capability)* is a feature that not every database has:

| Part of the feature | Internal package | Domain |
| --- | --- | --- |
| The lock in the plan of a query | `@internal/sql-relational-core` | SQL family |
| `forUpdate()` in the query builder | `@internal/sql-builder` | SQL family |
| `forUpdate()` in the ORM client | `@internal/sql-orm-client` | extensions |
| The list of the capabilities that each version of PostgreSQL has | `@internal/target-postgres` | targets |
| The SQL text `FOR UPDATE` | `@internal/adapter-postgres` | targets |

The framework has no part in it. The SQL family says in the plan that rows are to be locked, in words that belong to no single database.[^POS-99906] The PostgreSQL target says that PostgreSQL can do it, and its adapter writes the text. SQLite has no row locks, so its adapter refuses such a plan[^POS-99760] ([ADR 261](../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL,%20with%20one%20capability%20per%20strength%20or%20option.md)).

[^POS-99906]: **POS-99906.** A plan must say what a query does in words that belong to no single database. *Applies to:* The plans of the SQL family, for example with a row lock. The adapter writes the text for its database. Two things bring SQL text of their own: raw SQL, which the user writes, and a query function of a target or an extension, such as `ilike` for PostgreSQL, whose node has a template for its SQL.
[^POS-99760]: **POS-99760.** If an adapter can't write something, it must report an error that says so. *Applies to:* Every adapter. It may choose another form by itself only if this is still one statement with the same meaning. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)

In an early version, the code for writing contracts, the query builder and the ORM stood in one package. A change to one could break any other, and the code that runs queries was tied to SQL. Now the division limits how far a change reaches. The family for MongoDB was added without touching the packages for SQL, whose form it follows. The price is that the families repeat some patterns, because they can't share code directly,[^POS-36192] and that there are many packages to build and keep in step.

[^POS-36192]: **POS-36192.** Families may repeat patterns, because they must not share code directly. *Applies to:* Every family. What each family fills in, such as an interface or a base class, goes into the framework. Code that only their targets need stands beside the targets, from where a family can't import it.

The core of the framework is kept small, because all other parts rest on it.[^POS-68321] This is the principle [Thin core, fat targets](../principles.md#thin-core-fat-targets-the-core-stays-small-and-what-is-specific-to-a-database-is-in-its-target).

[^POS-68321]: **POS-68321.** The core of the framework must be kept small. *Applies to:* All code in the framework, because all other parts rest on it.

## The framework and each family have layers, and imports lead only inwards

A *layer* is the code with one responsibility. The SQL family has these layers, from the innermost to the outermost:

- `core`: what a contract for SQL and the schema of a SQL database look like.[^POS-23707] The *[contract](../glossary.md#contract)* is the file that describes the data that the application needs
- `authoring`: how the models that a user writes become a contract
- `tooling`: what `contract.d.ts`, the file with the types of a contract, contains for SQL
- `lanes`: how queries become plans. A *lane* is a way to write a query, such as the query builder
- `runtime`: how plans are run
- `family`: the family's descriptor, an object through which the commands get what the family supplies[^POS-78168]

[^POS-23707]: **POS-23707.** The layers of the SQL family must be, from the innermost to the outermost: `core`, `authoring`, `tooling`, `lanes`, `runtime` and `family`. *Applies to:* The SQL family. The framework and the MongoDB family have layers of their own.
[^POS-78168]: **POS-78168.** In the SQL family, `core` must say what a contract and a schema look like, `authoring` turn models into a contract, `tooling` supply what `contract.d.ts` contains, `lanes` turn queries into plans, `runtime` run plans, and `family` have the descriptor for the commands. *Applies to:* All code in `packages/2-sql-family`. The ORM client is an extension above the family.

Apart from the framework, code in the family imports from its own layer and from layers further in, but never from one further out.[^POS-54834] The framework and the MongoDB family have layers of their own, with the same rule. So no chain of imports can lead from one layer through others back to it.[^POS-54834] The numbers of the folders show the order: code in `4-lanes` doesn't import from `5-runtime`.[^POS-76249]

[^POS-76249]: **POS-76249.** The numbers of the folders must show the order: code imports from a folder with a lower number, and not from one with a higher number. *Applies to:* Folders that stand in the same folder, if the planes of the two allow it. Extensions may import from targets although both have the number 3. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#the-folders-are-numbered-and-code-imports-from-folders-with-a-lower-number)

For targets and extensions, there is no order of layers.[^POS-42543] The packages for one database stand in one folder and are numbered instead, and each imports only those of the folder that have a lower number.[^POS-79642] The adapter imports the target descriptor, and the driver imports neither of the two.[^POS-54921] They are separate packages, so that an application can replace one of them.[^POS-67725] MariaDB's packages stand in the folder of MySQL, because they are built on MySQL's[^POS-33433] ([ADR 278](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md)). [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md) shows the folders.

[^POS-42543]: **POS-42543.** Targets and extensions have no order of layers. *Applies to:* All code in `packages/3-targets` and `packages/3-extensions`. The packages of one database are ordered by the numbers of their folders.
[^POS-79642]: **POS-79642.** All packages for one database must stand in one folder, and import only those of this folder that have a lower number. *Applies to:* Every database in `packages/3-targets`, for the packages of its own database. A driver imports none of the others, although its number is higher. MariaDB's packages stand in the folder of MySQL and import MySQL's. Extensions for a single database stand elsewhere. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md), [Where the code of Prisma ORM stands: All packages for one database are in one folder](packages-and-layering/where-the-code-stands.md#all-packages-for-one-database-are-in-one-folder)
[^POS-54921]: **POS-54921.** A driver must not import the target descriptor or the adapter, and the adapter may import the target descriptor. *Applies to:* Every database in `packages/3-targets`. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#all-packages-for-one-database-are-in-one-folder)
[^POS-67725]: **POS-67725.** The target descriptor, the adapter and the driver must be separate packages, so that an application can replace one of them. *Applies to:* Every target. In npm, they are published together, with an entry point for each. *Why:* [What a published package contains](packages-and-layering/published-packages.md#an-application-with-its-own-adapter-imports-platform-packages-instead-of-the-facade), [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#all-packages-for-one-database-are-in-one-folder)
[^POS-33433]: **POS-33433.** MariaDB's packages must stand in the folder of MySQL, because they are built on MySQL's. *Applies to:* MariaDB. In all other cases, each database has a folder of its own.

`forUpdate()` of the query builder stands in the layer `lanes`, like the plan that it changes. It can add a lock to a plan, but can't run the plan, because the code for that is in a layer further out.[^POS-34264]

[^POS-34264]: **POS-34264.** What builds plans must not run them. *Applies to:* The query builder, raw SQL and every way to write queries that a package adds. The ORM client has a plan built and then gives it to the runtime. *Why:* [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)

## The control plane and the execution plane never import from each other

Commands and queries belong to two planes. The *control plane* has the code for commands, which emit a contract, and plan and run migrations. The *execution plane* builds and runs queries inside the application. They are kept apart so that an application needn't carry the code for migrations.[^POS-81935] What the execution plane needs from the control plane, it gets as data, above all as `contract.json`, the emitted contract.[^POS-72354]

[^POS-81935]: **POS-81935.** The control plane and the execution plane must never import from each other. *Applies to:* All code under `packages/`. So an application needn't carry the code for migrations.
[^POS-72354]: **POS-72354.** What the execution plane needs from the control plane, it must get as data. *Applies to:* All code that runs in an application, above all through `contract.json`. A client can also get the contract as the value that `defineContract` returns.

What both need is in the *shared plane*, such as the types of a contract and the code that validates one. The shared plane imports from neither of the two, so both can use it.[^POS-45441]

[^POS-45441]: **POS-45441.** The shared plane must import from neither the control plane nor the execution plane, and both may import from it. *Applies to:* All code in the shared plane, such as the types of a contract and the code that validates one. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#a-package-for-both-planes-has-the-entry-points-control-and-runtime)

Some packages belong to both planes. An adapter, for example, has a separate *entry point* for each, which is a path from which others can import: `/control` for commands and `/runtime` for the application.[^POS-35739] No module in it mixes the two.[^POS-59468] This is also why most extensions are named twice, in `prisma.config.ts` and in the client ([Extensions](extensions.md#a-team-adds-an-extension-by-naming-it-in-the-config-and-in-the-client)).

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Applies to:* Target descriptors, adapters and drivers. *Why:* [Writing a command](command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config), [Target descriptor, adapter and driver in detail](databases/parts.md#descriptors-can-be-imported-without-connecting-to-a-database), [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#a-package-for-both-planes-has-the-entry-points-control-and-runtime)
[^POS-59468]: **POS-59468.** No module may mix code for the control plane with code for the execution plane. *Applies to:* Every package that belongs to both planes. What both need stands in a module of the shared plane. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#a-package-for-both-planes-has-the-entry-points-control-and-runtime)

For row locks, the two planes meet in the contract. The team lists there which capabilities the application requires, among them `db.forUpdate`. `db sign`, a command, compares this list with what the PostgreSQL target says about the version of the database. The query builder, in the application, doesn't import from the target.[^POS-72939] It reads only the contract, and offers `forUpdate()` if `db.forUpdate` is listed there.

[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Applies to:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Why:* [Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)

Here is what domain, layer and plane mean together for the query builder:

| The query builder wants to import | Allowed? |
| --- | --- |
| the plan of a SQL query | Yes: it stands in the same layer |
| the code that runs SQL queries | No: its layer is further out |
| the TypeScript builder for contracts | No: its layer is further in, but it belongs to the control plane |
| MongoDB's query builder | No: it belongs to another family |

## Shared code belongs in an inner layer, or beside the targets that need it

Within a family, code that several packages need stands in the innermost layer in which it is used, or in one further in.[^POS-85444] If no layer is right for all who need it, the code is divided in the wrong way, and it is the division that has to change.[^POS-55965]

[^POS-85444]: **POS-85444.** Code that several packages of a family need must stand in the innermost layer in which it is used, or in one further in. *Applies to:* Every family.
[^POS-55965]: **POS-55965.** If no layer is right for all code that needs something, the code must be divided differently, and the rule for imports must not be broken. *Applies to:* Every family and the framework.

Families and targets also have code in common. It goes into the framework if it is an *affordance*: something that each of them fills in, such as an interface or a base class.[^POS-97898] Some code is needed by several targets, but filled in by none, such as the check whether a text is a decimal number. If the framework took in such code, its core would grow with it. Therefore this check stands beside the targets, in a package that depends on no database and no family.[^POS-91310] Code that only one family can use stays in that family[^POS-78831] ([ADR 314](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).

[^POS-97898]: **POS-97898.** Code that several targets or families have in common may go into the framework only if each of them fills it in, such as an interface or a base class. *Applies to:* What families and targets have in common. The framework also has code of its own that serves all databases, and others may use it, for example the commands, the code that writes a contract to its files, the calls of middleware, the parser for the Prisma Schema Language, and the basic helpers in its lowest layer.
[^POS-91310]: **POS-91310.** Code that several targets need, but none fills in, must stand beside the targets, in a package that depends on no database and no family. *Applies to:* Also code that only targets of one family use so far, if it isn't tied to this family. For example the check whether a text is a decimal number. Code that only one family can use stays in that family. The folder is `packages/3-targets/0-shared`. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#3-targets0-shared-has-the-code-that-targets-of-both-families-share)
[^POS-78831]: **POS-78831.** Code that only one family can use must stay in that family. *Applies to:* Code that several targets of the family need, for example what builds SQL expressions.

Each kind of row lock and each option has a capability of its own.[^POS-67790] In the query builder, `forUpdate()` needs `db.forUpdate`, and with the option `skipLocked` also `db.lockSkipLocked`. In the ORM client, it always needs `db.lockOf` as well, because the ORM client names the table whose rows are to be locked. The query builder, the ORM client and PostgreSQL's adapter have to know which capability belongs to what. So this is written once, in the SQL family, beside the lock in the plan.[^POS-56995] All three may import from there, and the framework needs to know nothing of it.

[^POS-67790]: **POS-67790.** Each kind of row lock and each option of one must have a capability of its own. *Applies to:* SQL databases, in the query builder and the ORM client, such as `db.forUpdate` and `db.lockSkipLocked`. In the ORM client, a lock always needs `db.lockOf` as well, because it names the table whose rows are to be locked.
[^POS-56995]: **POS-56995.** Which capability belongs to which row lock must be written only once, in the SQL family. *Applies to:* The query builder, the ORM client and PostgreSQL's adapter, which all read it there.

## The framework and the families call targets through interfaces

The code that runs SQL queries stands in the SQL family, and needs the SQL text from an adapter. It can't import one, because adapters belong to targets, which a family may not import. So the family defines an interface, which says "write this plan as a statement", and the adapter of each SQL target implements it.[^POS-77339] The code that runs queries calls the adapter by this interface, and doesn't know for which database it is.[^POS-28075] Both sides import the interface, and the family imports no adapter. An interface that is called on one side and implemented on the other is known as a *service provider interface*, or SPI.

[^POS-77339]: **POS-77339.** If inner code has to call something that is implemented further out, it must call it through an interface or an abstract base class that doesn't stand further out than the caller. *Applies to:* Every such call, for example of an adapter by the code that runs SQL queries. The inner code never imports the implementation. If the inner code can describe the difference itself, it has a base class whose methods the outer code fills in, and no interface. *Why:* [Structures that recur in the code](packages-and-layering/recurring-structures.md#an-inner-layer-defines-an-interface-that-outer-layers-implement)
[^POS-28075]: **POS-28075.** Shared code must call an interface that each target implements, and never ask which database it is working with. *Applies to:* The framework and the families. Asking the adapter for the name of its database, and then deciding in the shared code, is the same mistake. *Why:* [Databases](databases.md), [Databases: Databases](databases.md#databases), [Databases: The framework and the families never check which database they work with](databases.md#the-framework-and-the-families-never-check-which-database-they-work-with)

The place of an interface follows from the types that it names, and not from who implements it. It stands in the innermost layer in which these types are known[^POS-18041] ([ADR 185](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)). The framework has a general interface for adapters, which names no query. The one that writes statements names the plan for SQL. So it stands in the SQL family, in `lanes`, beside the plan.

[^POS-18041]: **POS-18041.** An interface that is implemented further out must stand in the innermost layer in which all types that it names are known. *Applies to:* Every interface of this kind, wherever its implementations are. *Why:* [Structures that recur in the code](packages-and-layering/recurring-structures.md#an-inner-layer-defines-an-interface-that-outer-layers-implement)

Such an interface is for something that every database can do in its own way.[^POS-32218] If only some databases can do it, there is a capability, and the code that builds a query reads in the contract whether it is listed ([Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call)). Row locks need both: capabilities decide whether `forUpdate()` can be used, and the adapter writes it. [Structures that recur in the code](packages-and-layering/recurring-structures.md) says more on interfaces, and describes five other structures.

[^POS-32218]: **POS-32218.** Shared code must use an interface for what every database can do in its own way, and a capability for what only some databases can do. *Applies to:* Differences in how SQL databases carry out what shared code asks for. Data types, operations and kinds of objects that only one database has are added by its target, and are no capabilities. Row locks need both: capabilities say whether a lock can be used, and the adapter writes it.

## In CI, `pnpm lint:deps` checks imports against domain, layer and plane

The domain, the layer and the plane of the code are written down in one file, `architecture.config.json`.[^POS-97040] An entry names a folder or a file, and says what applies to the code there:

[^POS-97040]: **POS-97040.** The domain, the layer and the plane of all code must be recorded in `architecture.config.json`. *Applies to:* Every source file of an internal package. Examples, integration tests and scripts have no entries.

```json
{ "glob": "packages/2-sql-family/1-core/**", "domain": "sql", "layer": "core", "plane": "shared" }
```

The file calls the control plane `migration` and the execution plane `runtime`. A package that belongs to both planes has several entries, one for each part.[^POS-35433]

[^POS-35433]: **POS-35433.** Each source file of an internal package must have exactly one entry in `architecture.config.json`. *Applies to:* Every internal package. A package that belongs to several planes has an entry for each part, and the entries must not overlap. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#a-package-for-both-planes-has-the-entry-points-control-and-runtime)

The command `pnpm lint:deps` compares the imports within an internal package with these entries.[^POS-10994] In PostgreSQL's adapter, for example, a module for commands may not import one for the application. Between the packages of a database, the command compares the imports with the numbers of the folders. The command also fails if a source file of a package has no entry or more than one,[^POS-35433] so somebody who adds a package has to decide where it belongs. For targets and extensions, an entry has a layer, too, but it restricts nothing. Examples, integration tests and scripts use code from many layers. They have no entries, and the rules don't apply to them.[^POS-22959]

[^POS-10994]: **POS-10994.** `pnpm lint:deps` must fail if an import within an internal package breaks the rules for domain, layer and plane, or if a source file has no entry or more than one in `architecture.config.json`. *Applies to:* Every internal package, also in CI. Of the rules for imports between internal packages, the command checks only the numbers of the folders of a database, that no database depends on another, and that the framework names no target package. The others hold there without a check. The command has further checks, for example that only facades export names of other packages.
[^POS-22959]: **POS-22959.** The rules for imports by domain, layer and plane don't apply to examples, integration tests and scripts. *Applies to:* Code that uses many layers and isn't part of an internal package. An example still imports only published packages, as an application does.

## Prisma publishes some packages for applications, and others for authors of extensions

An internal package can't be installed. Its code reaches npm only as a part of a published package.[^POS-19733] What others need of it has entry points there, such as `@prisma/orm-family-sql/runtime`. So internal packages can be moved without changing what others import.[^POS-15372]

[^POS-19733]: **POS-19733.** An internal package must not be published on npm: its code gets there only as a part of a published package. *Applies to:* Every package outside `packages/9-public`.
[^POS-15372]: **POS-15372.** Moving an internal package must not change what applications and extensions import. *Applies to:* Every internal package. What others need of it has entry points in a published package.

| Published packages | What is in them | Meant for |
| --- | --- | --- |
| *[Facades](../glossary.md#facade)*, one for each database, such as `@prisma/orm-postgres` | the parts for this database, put together | applications |
| Extensions, such as `@prisma/orm-extension-pgvector` | what only some applications need | applications |
| Library integrations, such as `@prisma/orm-better-auth` | the connection of another library to the application's client | applications |
| *[Platform packages](../glossary.md#platform-package)*: `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-…`, `@prisma/orm-target-…` | the framework, the families and the targets | authors of extensions |

[^POS-94291]

[^POS-94291]: **POS-94291.** Facades, extensions and library integrations are published for applications, and platform packages for authors of extensions. *Applies to:* Every published package. Whoever writes a database target also builds on platform packages. An application lists the platform packages, but its code hardly imports from them.

The framework is published as two packages.[^POS-58908] Its layer `tooling`, with the commands, is `@prisma/orm-toolchain`, and needs large libraries for its work. The aim is that a deployed application doesn't load these.[^POS-46190]

[^POS-58908]: **POS-58908.** The framework must be published as two packages: its layer `tooling` as `@prisma/orm-toolchain`, and the rest as `@prisma/orm-framework`. *Applies to:* The framework. `@prisma/orm-framework` also contains the code that several targets share. *Why:* [What a published package contains](packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)
[^POS-46190]: **POS-46190.** A deployed application is meant not to load `@prisma/orm-toolchain`. *Applies to:* Every application, because the commands need large libraries, such as a code formatter. This isn't so yet: families and targets still depend on it. *Why:* [What a published package contains](packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)

What is Generally Available in a package is promised until the next major version. So a package publishes a name only for a reason, usually because something outside it uses the name.[^POS-51697] [What a published package contains](packages-and-layering/published-packages.md) lists these reasons ([ADR 242](../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)).

[^POS-51697]: **POS-51697.** A package may publish a path or a name only for a reason, usually because something outside it uses it. *Applies to:* Every published package that is Generally Available, because the name is then promised until the next major version. The reasons are a file that Prisma ORM has written, an application or the documentation for users, another published package or product of ours, and a type in the signature of a published name. An error message that tells users to call a name counts as documentation. Upgrade guides, release notes and the tests of example applications don't count. Also published are types with which users annotate their own code, unless they can write the same with other published types, all members of a set from which users choose if one member has a reason, and, with `ea_` in front, names that only an unfinished package of ours uses. Names that only stand together in a module are no such set, and neither are codec ids. *Why:* [What a published package contains](packages-and-layering/published-packages.md), [What a published package contains: A published name needs a reason, such as use by applications](packages-and-layering/published-packages.md#a-published-name-needs-a-reason-such-as-use-by-applications)

Of the five parts of row locks, the lock in the plan, the query builder and the ORM client are published in `@prisma/orm-family-sql`, and PostgreSQL's two in `@prisma/orm-target-postgres`. So the ORM client is published together with the family, although it belongs to the extensions domain.[^POS-33629]

[^POS-33629]: **POS-33629.** The ORM client for SQL databases must be published in `@prisma/orm-family-sql`. *Applies to:* The ORM client for SQL databases, although it belongs to the extensions domain. *Why:* [What a published package contains](packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)

## An application imports Prisma ORM from one package for its database, such as `@prisma/orm-postgres`

This package is called the *facade* of the database. It connects the framework, the family, the target descriptor, the adapter and the driver, and offers what the code of an application needs from them.[^POS-85051] Extensions and library integrations are imported from their own packages.[^POS-18800] Files that Prisma ORM generates in the application import from the facade and the extensions, too.[^POS-37223] So the shop imports its client from one place, and doesn't see that `forUpdate()` has five parts:

[^POS-85051]: **POS-85051.** The facade of a database must connect the parts for this database, and offer everything that the code of an application needs from them. *Applies to:* Every facade. An application imports from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, in code that does the work of an extension, if it replaces a part, such as the adapter, or in a test that calls the planner or the runner for migrations by hand. *Why:* [What a published package contains](packages-and-layering/published-packages.md#as-a-rule-only-a-facade-re-exports-names-from-other-packages)
[^POS-18800]: **POS-18800.** An application must import extensions and library integrations from their own packages, and not from the facade. *Applies to:* Every extension and library integration that is published as a package. The ORM client belongs to the extensions domain, but applications get it from the facade.
[^POS-37223]: **POS-37223.** The files that Prisma ORM generates in an application must import only from packages that the application lists, by a name that is private to its own package, or by a relative path from another generated file. *Applies to:* `contract.d.ts` and `migration.ts`, normally from the facade and the extensions. An application without a facade names modules of its own in the config. *Why:* [What a published package contains](packages-and-layering/published-packages.md#generated-files-import-only-from-packages-that-the-application-lists)

```ts
import postgres from '@prisma/orm-postgres/runtime';

export const db = postgres({ contract, url });
```

An application imports from a platform package only in three cases:[^POS-49155] in `prisma.config.ts`, for a setting that the facade doesn't offer; in code that does the work of an extension; and if the team [replaces a part, such as the adapter, by its own](packages-and-layering/published-packages.md#an-application-with-its-own-adapter-imports-platform-packages-instead-of-the-facade). Whatever else an application uses, the facade has to offer.[^POS-85051]

[^POS-49155]: **POS-49155.** The code of an application may import from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as the adapter. *Applies to:* Every application. A test that calls the planner or the runner for migrations by hand may import from them, too.

## An extension is built on the platform packages

An author chooses from the platform packages by what the extension does. The one for pgvector uses the framework, the SQL family and the PostgreSQL target package. Prisma ORM's cache works with every database, and uses only the framework. These packages are the same for Prisma's own extensions and for those of others.[^POS-28688] Only the extension for Supabase is built on a facade, because it extends the client that PostgreSQL's facade creates[^POS-93595] ([Writing an extension](extensions/writing-an-extension.md#an-extension-lists-prisma-orms-packages-as-peer-dependencies)).

[^POS-28688]: **POS-28688.** Prisma's own extensions must build on the same platform packages as those of others. *Applies to:* Every extension except the one for Supabase, which is built on PostgreSQL's facade. Names below Generally Available that are on a list are kept until the next major version for Prisma's own extensions, but not for others.
[^POS-93595]: **POS-93595.** An extension must not depend on a package that applications import for their database, such as `@prisma/orm-postgres`. *Applies to:* Every extension, because others can publish such a package, too, and the extension should work with each. The one for Supabase is the exception, because it extends the client of that package. *Why:* [Writing an extension](extensions/writing-an-extension.md#an-extension-lists-prisma-orms-packages-as-peer-dependencies)

Support for a further database is built on platform packages, too.[^POS-84975] Suppose that a company wants to support CockroachDB, which has row locks like those of PostgreSQL. It writes a target that extends PostgreSQL's, and that says which capabilities CockroachDB has. Only [what differs](databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family) has to be written. The lock in the plan and `forUpdate()` are there already. So nothing has to be changed in the framework or the family.[^POS-75993]

[^POS-84975]: **POS-84975.** Support for a further database must be built on the platform packages. *Applies to:* Every database whose support is written outside Prisma's repository. A target in the repository consists of internal packages. If the database is like one that has a target, the new target extends that one.
[^POS-75993]: **POS-75993.** It must be possible to add a database without changing the framework. *Applies to:* Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. *Why:* [Databases: Databases](databases.md#databases), [Databases: A new database needs a new target, and sometimes a new family](databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family)

## Prisma ORM's packages are peer dependencies, so an application has one copy of each

When the framework creates a value of a data type, such as the default value of a `vector` column, it marks the value. Only the same copy of the framework can read this mark.[^POS-42555] If an application has two copies, one refuses such values of the other, and the error doesn't show the cause. This could happen if an extension brought a copy of its own.

[^POS-42555]: **POS-42555.** An application must have only one copy of each platform package. Two copies of the framework, for example, break it, because only the copy that has marked a value of a data type can read the mark. *Applies to:* Every application, for the code that exchanges values with it. Prisma Composer loads a second copy on purpose, and hands none of its values to the application. *Why:* [What a published package contains](packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)

So the packages that an application installs name each other as *peer dependencies*:[^POS-68539] a package doesn't bring the others, but uses those that the application has installed. The application therefore lists the facade and all packages that the facade needs in its `package.json`, although its code hardly imports from these.[^POS-13140] `prisma orm init` writes these lines[^POS-96567] ([ADR 329](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)). For the same reason, the code of an internal package is published in only one package.[^POS-79974] The facade only refers to the platform packages, and has no copy of their code.[^POS-92443]

[^POS-68539]: **POS-68539.** The packages of Prisma ORM must name each other as peer dependencies, and never as ordinary ones. *Applies to:* Every published package that an application installs. The `prisma` tool, which is a program, brings its own packages.
[^POS-13140]: **POS-13140.** An application must list the facade and all packages that the facade needs in its own `package.json`. *Applies to:* Every application with a facade, also for the library of its database. One that connects the parts itself lists the platform packages without a facade. `@prisma/cli-engine` isn't listed, because the `prisma` tool brings it, except in a Yarn project with `nmHoistingLimits: dependencies`.
[^POS-96567]: **POS-96567.** `orm init` must write the lines in `package.json` for the facade, for all packages that the facade needs, and for `prisma`. *Applies to:* Every run that sets up a project, except with `--skip-install`, where the facade and the packages that it needs must be installed already. It leaves out `@prisma/cli-engine`. It keeps the lines that the project has already for the facade and the packages that the facade needs. The line for `prisma` gets the same kind of range as those for `@prisma/orm-toolchain` and `@prisma/orm-framework`. If these two differ in kind, or one is missing or is a `catalog:` or `workspace:` line, the command leaves the line for `prisma` as the package manager wrote it, and warns. Only a project that lists a package of Prisma Composer is different: there, the command makes every Prisma line exact, at the installed version, also those that the project has already and the one for `prisma`. Even there, it leaves a line as it is, and warns, if the line is for a package that the facade needs but at a version that doesn't fit, or if it can't read which version is installed. In a project that keeps its Prisma 7 schema, the same rules hold, and the command also moves the packages of Prisma 7.
[^POS-79974]: **POS-79974.** The code of an internal package must be published in only one package, and others must refer to it. *Applies to:* Every internal package. *Why:* [What a published package contains](packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)
[^POS-92443]: **POS-92443.** A facade must contain no copy of the code of other packages, but only refer to it. *Applies to:* Every facade, so that an application has one copy, and can replace a part. *Why:* [What a published package contains](packages-and-layering/published-packages.md#an-application-with-its-own-adapter-imports-platform-packages-instead-of-the-facade)

This is about a single application. In a monorepo with applications on different releases of Prisma ORM, npm and one mode of Bun can still install two copies for one of them. Such applications should stay on one release, or use another package manager or mode.[^POS-10541]

[^POS-10541]: **POS-10541.** The applications in a monorepo should be on the same release of Prisma ORM. *Applies to:* Monorepos that use npm, or Bun in its hoisted mode, because one of the applications can otherwise get two copies. Other package managers give each application one copy.

## All packages of a release share a release number, such as 8.4

Release 8.4 publishes all these packages as `8.4.…`, whether or not they have changed.[^POS-87437] So packages belong together if they have the same release number. The rest of the version belongs to each package, and shows its *[maturity level](../glossary.md#maturity-level)*, as in `8.4.0-ea.0` for Early Access.[^POS-23805] So the support for each database can become Generally Available at its own time[^POS-19142] ([Versions and support](../../oss/versioning.md)).

[^POS-87437]: **POS-87437.** A release must publish all packages with the same release number, whether or not they have changed. *Applies to:* Every published package of Prisma ORM. The release number is the major and minor version, such as `8.4`. A single package can later get a fix with a version of its own.
[^POS-23805]: **POS-23805.** The version of a package must show its maturity level after the release number. *Applies to:* Every published package of a release. One that is Generally Available has a plain version, such as `8.4.0`. The versions of development builds show no level.
[^POS-19142]: **POS-19142.** The support for each database may become Generally Available at its own time. *Applies to:* Every database, by the level of its facade. A package that is Generally Available needs only packages that are, too.

A facade and the platform packages accept each other only from the same release, because they are tested together.[^POS-96835] An extension that Prisma publishes, and that uses only what is Generally Available, also accepts later releases of the same major version. We recommend the same for the extensions of others.[^POS-48633] So the shop can update to 8.4, and keep one of Prisma's extensions that was made for 8.3.

[^POS-96835]: **POS-96835.** A facade and the platform packages must accept each other only from the same release. *Applies to:* Every facade and platform package, by the ranges of their peer dependencies.
[^POS-48633]: **POS-48633.** An extension or a library integration that uses only what is Generally Available must accept all later releases of the same major version of Prisma ORM. *Applies to:* Every extension and library integration that Prisma publishes, from the release on that has everything it needs. The exception is a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. For those of others, it is a recommendation, because their maintainers decide. *Why:* [Library integrations](extensions/connecting-another-library.md#the-application-owns-the-librarys-models-and-their-tables), [Writing an extension](extensions/writing-an-extension.md#an-extension-lists-prisma-orms-packages-as-peer-dependencies)

All these packages are called `@prisma/orm-…`.[^POS-31891] A facade is named after its database alone, and a library integration after its library.[^POS-38641] Most of the others say what they are, by `family`, `target` or `extension` in the name. A package by somebody else should be called `prisma-orm-<name>`, such as `prisma-orm-cockroachdb`, or `@scope/prisma-orm-<name>` in a scope of its own[^POS-41667] ([ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).

[^POS-31891]: **POS-31891.** All published packages of Prisma ORM must be called `@prisma/orm-…`. *Applies to:* Every package that Prisma publishes from this repository. The `prisma` tool comes from another one. *Why:* [What a published package contains](packages-and-layering/published-packages.md#all-published-packages-are-in-the-prisma-scope)
[^POS-38641]: **POS-38641.** A facade must be named after its database alone, and a library integration after its library alone. *Applies to:* Prisma's own packages, such as `@prisma/orm-postgres` and `@prisma/orm-better-auth`. *Why:* [What a published package contains](packages-and-layering/published-packages.md#all-published-packages-are-in-the-prisma-scope)
[^POS-41667]: **POS-41667.** A package for Prisma ORM should be named `prisma-orm-<name>`, or `@scope/prisma-orm-<name>` by a publisher with an npm scope. *Applies to:* Packages that somebody other than Prisma publishes, except one that provides only a driver for a database that Prisma ORM supports already. If the scope already says what the package is, `@scope/prisma-orm` is enough. *Why:* [Writing an extension](extensions/writing-an-extension.md#community-packages-should-be-named-prisma-orm-name-and-list-the-keyword-prisma-orm-extension)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [What a published package contains](packages-and-layering/published-packages.md): Which paths and names a published package of Prisma ORM offers, why only a facade passes on names of other packages, why each internal package is published in a single place, how an application replaces a part such as the adapter, how extensions for PostgreSQL's own modules are published, and how a published name is replaced. For example: a name that nothing outside its package uses isn't published. Which packages there are, and for whom, is explained on Packages and layering.
- [Structures that recur in the code](packages-and-layering/recurring-structures.md): Six structures in which much of Prisma ORM's code is written: services behind an interface, interfaces that are implemented further out, immutable classes with a visitor, data that framework, family and target define together, data whose JSON is authoritative, and interfaces to which packages add types. For each, which problem it solves, when it is used and when not, and which mistakes undo it. For example: users of a service never see its class, while the nodes of a query's tree are classes that everybody sees.
- [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md): The folders of Prisma ORM's repository: what each layer of the framework, of SQL and of MongoDB is responsible for, how the packages of one database are ordered, where code goes that several targets share, how a package serves both planes, and how internal packages are named. For example: the facade of a database may import its target descriptor, its adapter and its driver. Why the code is divided like this is explained on Packages and layering.

**ADR**

- [ADR 140: Package Layering & Target-Family Namespacing](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)
- [ADR 153: Extension Package Naming Convention](../../architecture%20docs/adrs/ADR%20153%20-%20Extension%20Package%20Naming%20Convention.md)
- [ADR 185: SPI types live at the lowest consuming layer](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)
- [ADR 242: Public npm surface: single `@prisma` scope with consolidated publish packages](../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)
- [ADR 278: Each database's packages live in one folder](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md)
- [ADR 308: Community packages are named `prisma-orm-<name>`](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)
- [ADR 313: Postgres extension packs are published by tier](../../architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
- [ADR 314: Code shared by several targets' type implementations lives in one package](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)
- [ADR 329: An application lists the platform packages, and our packages name each other as peers](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)
- [ADR 345: A package publishes what someone outside it uses, and only a facade passes on another package's names](../../architecture%20docs/adrs/ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md)

**Undivided Page**

- [Package Layering & Naming Conventions](../../architecture%20docs/Package-Layering.md): Decides which package may import which, by domain, layer and plane, how internal packages are named, and what to register for a new one. Explains the folder tree under `packages/`, which package stands where, and how `pnpm lint:deps` checks imports. Where it differs from Packages and layering, that page is right.
- [Repo Map & Layering](../../onboarding/Repo-Map-and-Layering.md): It decides how the source files of a database's packages divide into the migration, runtime and shared planes, where code goes that several databases share, and how a new target package is registered. It explains how `pnpm lint:deps` checks this, and why the registered globs may not overlap. ADR 140 forbids some imports that it allows, such as from shared code.
- [Extension Packs — Naming and Layout Conventions](../../reference/Extension-Packs-Naming-and-Layout.md): Decides how the private packages of extensions are named, where they stand in the repository, and what they may import. Explains the source folders, the entry points and the entries in `architecture.config.json` that a new extension needs. What it says of entry points is partly out of date.
- [Package Naming Conventions](../../reference/Package%20Naming%20Conventions.md): Decides which scope a package has (`@prisma`, `@internal` or `@repo`), how packages of each kind are named, and that only what stands in `packages/9-public/` is published. Explains the folders, how packages list each other in the workspace, and which checks enforce this. ADR 242 decides the published packages.

**Pages of other subjects that concern this one**

- [ADR 015: ORM as an optional extension over the SQL query builder](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md) (Queries): The ORM client is its own package above the SQL family, and no package of the family depends on it. It builds the same relational AST as the SQL query builder and writes no SQL. The builder has no models, relations or includes. Applications can use the builder or raw SQL alone, but the database packages always bundle the ORM.
- [ADR 163: Provider-invoked source interpretation packages](../../architecture%20docs/adrs/ADR%20163%20-%20Provider-invoked%20source%20interpretation%20packages.md) (Data contract): Code that parses and interprets one way of writing a contract, such as the Prisma schema language, stands in an authoring package of its own, which the contract's provider calls. The interpreter reads no files or config and returns structured diagnostics. The command line only calls `contract.source.load()` and never imports such a package, so new sources need no change there.
- [ADR 219: Database driver coupling: framework owns user-facing types; driver is a single-major peer dependency](../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md) (Databases): The application installs the database driver, such as `pg` or `mongodb`, as a peer dependency, and we support one major version at a time. A new major is a breaking release of ours. We re-export driver classes that users exchange with us, such as `ObjectId`, without wrapping them, and build no published type from the driver's option types.
- [ADR 222: Version support policy](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) (Versions and support): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.
- [ADR 324: Generated files import from the module the facade names](../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md) (Data contract): The config names the module from which `contract.d.ts` imports its types, and the one for migration files. The facade's `defineConfig` sets both, also in a facade from another author. If a name is missing, the command stops and writes nothing. Nothing is read from `package.json` or a list of packages. Each target, adapter and extension states an importable module for its types.
- [ADR 328: A library integration uses only published entrypoints, and its models live in the application's contract](../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md) (Extensions): A package that connects an outside library, such as `@prisma/orm-better-auth`, imports only packages that Prisma publishes, as peer dependencies. The library's tables are models in the application's own contract, not in a contract space. The package reports missing models, and adds them to the Prisma schema only when the developer asks. It never changes the database's tables.

<!-- recall:end -->
