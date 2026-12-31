---
type: Subject Page
title: "Packages and layering"
description: "How the code of Prisma ORM is divided so that a new database seldom needs a change to the framework: which code serves all databases and which a single one, what may import what, how the framework calls a family or a target, and where new code goes. For example: the commands and the client never import each other's code. Which packages are published on npm is explained on \"Prisma ORM's npm packages\", and what the code for one database consists of on \"Databases\"."
x-belongs-to: /design/overview.md
x-presents: [POS-81935]
---

# Packages and layering

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The code of Prisma ORM is divided into many small packages: some serve every database, and each database has others of its own. The packages for a database may import those that serve every database, and are never imported by them,[^POS-25005] so you can usually add a database without changing the framework[^POS-75993].

[^POS-25005]: **POS-25005.** The framework must not import from any other domain. *Scope:* All code in `packages/1-framework`.
[^POS-75993]: **POS-75993.** It must be possible to add a database without changing the framework. *Scope:* Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases: Databases](databases.md#databases), [Databases: Another database needs a new target, and sometimes a new family](databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a database](databases/adding-a-database.md#adding-a-database), [Adding a family of databases](databases/adding-a-family.md#adding-a-family-of-databases)

The packages that serve every database are called the *framework*. It consists of a small *core*, which defines contracts and plans, brings a query to its result and keeps to the rules that you have set for a database, and of the tools around it, such as the command line. What is particular to PostgreSQL, such as its SQL, its types and how its tables are changed, is in its *[target](../glossary.md#target)*, and MySQL has one of its own.[^POS-16708] What the two have in common, because both are SQL databases, is in a *[family](../glossary.md#family)* between the framework and the targets[^POS-17958].

[^POS-16708]: **POS-16708.** What is specific to one database must be in the targets domain. *Scope:* The target descriptor, the adapter and the driver of every database. An extension can work with a single database, too, but is optional.
[^POS-17958]: **POS-17958.** A family must know only one data model and one query language, and no single database. *Scope:* Every family, such as SQL and MongoDB.

This division is Prisma ORM's principle of a [thin core and fat targets](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), put into practice.[^PRI-852760] If you add a database, you write packages for it. As a rule, you needn't change the framework, and needn't wait for us[^POS-75993].

[^PRI-852760]: **PRI-852760.** **Thin core, fat targets** What can be built outside the core of Prisma ORM isn't built into it, and what is particular to a database stands in the extension for this database. *Explained in:* [Principles](../principles.md), [Principles: Thin core, fat targets: what can be built outside the core isn't built into it](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Purpose](../purpose.md#what-this-project-is), [Extensions](extensions.md#extensions)

CI checks a part of the rules on this page. It checks every import from one file to another within the same internal package. Between packages, it checks only three things: that the framework names no internal *target package*, such as `@internal/target-postgres`, that no database depends on another, except MariaDB on MySQL, and that the packages of one database import each other in the right order. All other rules for imports between packages rest on you and on whoever reviews your code ([Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md)).[^POS-10994]

[^POS-10994]: **POS-10994.** `pnpm lint:deps` must fail if an import within an internal package breaks the rules for domain, layer and plane, or if a source file has no entry or more than one in `architecture.config.json`. *Scope:* Every internal package, also in CI. Of the rules for imports between internal packages, the command checks only the numbers of the folders of a database, that no database depends on another, and that the framework names no target package. The others hold there without a check. The command has further checks, for example that only facades export names of other packages. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)

The example on this page is a lock on a row. A shop has one unit of a product left, and two customers buy it at the same moment. If both transactions read the product with `forUpdate()`, the first one locks the row, and the second waits until the first has ended. It then reads that none is left:

```ts
const product = await tx.orm.public.Product.where({ id: productId }).forUpdate().first();
```

On PostgreSQL, this adds the clause `FOR UPDATE` to the `SELECT`. SQLite has no such clause.

## Each database has packages of its own around one framework

The framework, the families, the targets and the extensions are kept apart. The file in which this is recorded calls such a group a *domain*, which has nothing to do with the domain of your application:

- **The framework** serves every database.[^POS-63568]
- **A family** serves the databases that have the same data model and query language. There are two, each a domain of its own: one for SQL and one for MongoDB. What PostgreSQL and SQLite have in common, such as tables and rows, is written only once, in the SQL family.[^POS-17958]
- **A target** is the support for a single database, such as PostgreSQL. All targets form one domain.[^POS-16708]
- **[Extensions](../glossary.md#extension)** are optional. They are built on top of the others, which work without them.[^POS-98149] One of them is the package for pgvector, which adds vector search to PostgreSQL.

[^POS-63568]: **POS-63568.** The domain of code must say which databases it is for: all, those of one family, or a single one. *Scope:* All code under `packages/`. What is optional and built on top of the others is in the extensions domain, whatever it knows about databases. Code that several targets share is in the targets domain. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#where-the-code-of-prisma-orm-is)
[^POS-98149]: **POS-98149.** What is optional and built on top of the framework, the families and the targets must be in the extensions domain, and the others must work without it. *Scope:* Every optional part, whatever it knows about databases, such as the package for pgvector. The facades of SQL databases still contain the ORM client.

The ORM client for SQL databases is an extension, too, because an application can do without it.[^POS-35435] It is an internal package of its own above the SQL family, and nothing in the family may depend on it.[^POS-89531] The application can write its queries with the *query builder* instead, which puts a SQL statement together in TypeScript ([ADR 015](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)). The package that an application imports for its SQL database offers both[^POS-98149].

[^POS-35435]: **POS-35435.** An application must be able to query without using the ORM client. *Scope:* Every application on a SQL database, with the query builder or raw SQL. The facade contains the ORM client all the same. *Explained in:* [Principles](../principles.md#compose-dont-configure-you-add-parts-and-set-no-global-flags), [Purpose](../purpose.md#what-not-to-assume), [Queries](queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns)
[^POS-89531]: **POS-89531.** The ORM client must be an internal package of its own above the SQL family, and nothing in the family may depend on it. *Scope:* The ORM client for SQL databases.

A feature such as the lock is spread over several domains, so that only the last pieces belong to PostgreSQL. The ORM client first describes the statement in a value, the *[plan](../glossary.md#plan)*: read this product, and lock its row. Then a part of PostgreSQL's target, the *[adapter](../glossary.md#adapter)*, writes the SQL from the plan. Five packages have a share in this:

| What it does | Internal package | Domain |
| --- | --- | --- |
| Describes a lock in the plan | `@internal/sql-relational-core` | SQL family |
| Offers `forUpdate()` in the query builder | `@internal/sql-builder` | SQL family |
| Offers `forUpdate()` in the ORM client | `@internal/sql-orm-client` | extensions |
| Lists what each version of PostgreSQL can do, among other things lock rows | `@internal/target-postgres` | targets |
| Writes `FOR UPDATE` | `@internal/adapter-postgres` | targets |

The SQL family describes the lock in words that belong to no single database: what is locked, and what to do if somebody else holds the lock.[^POS-99906] Only PostgreSQL's adapter knows that PostgreSQL calls this `FOR UPDATE`. The framework has no share in it ([ADR 261](../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL,%20with%20one%20capability%20per%20strength%20or%20option.md)).

[^POS-99906]: **POS-99906.** A plan must say what a query does in words that belong to no single database. *Scope:* The plans of the SQL family, for example with a row lock. The adapter writes the text for its database. Two things bring SQL text of their own: raw SQL, which the user writes, and a query function of a target or an extension, such as `ilike` for PostgreSQL, whose node has a template for its SQL.

## The framework and the families never import from a target

The framework imports from no other domain.[^POS-25005] A family imports only from the framework, and never from another family.[^POS-46731] A target imports from the framework and the families, and an extension from every domain. A target may also build on another one of its family, as MariaDB's does on MySQL's[^POS-10044] ([ADR 140](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)).

[^POS-46731]: **POS-46731.** A family may import only from the framework, and never from another family, a target or an extension. *Scope:* Every family, so that a change for the one can't break the other. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#code-never-imports-from-folders-with-a-higher-number)
[^POS-10044]: **POS-10044.** Targets may import only from the framework, the families and their own domain, and extensions from every domain. *Scope:* Every target and every extension. Within the targets domain, a package may import the code that several targets share, and packages of its own database with a lower number. In Prisma's repository, only MariaDB's packages may import those of another database, MySQL. A target from somebody else may build on another target of its family. The facades of SQL databases also contain the ORM client, which belongs to the extensions domain. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#code-never-imports-from-folders-with-a-higher-number)

```mermaid
flowchart RL
  E["Extensions"] --> T["Targets"] --> F["Families: SQL, MongoDB"] --> W["Framework"]
```

The diagram shows only the shortest arrows. An extension may also import directly from a family, for example.

These rules limit how far a change can reach. As long as you change neither the framework nor what several targets share, a change for MongoDB can't break SQL.[^POS-46731] When MongoDB was added, no package for SQL had to be touched.

They also have a price. The two families may not share code directly, so they repeat some patterns,[^POS-36192] and there are many packages to keep in step.

[^POS-36192]: **POS-36192.** Families may repeat patterns, because they must not share code directly. *Scope:* Every family. What each family fills in, such as an interface or a base class, goes into the framework. Code that only their targets need stands beside the targets, from where a family can't import it.

## The framework and the families define interfaces, and targets implement them

If the framework or a family needs something that differs between databases, it defines an interface or a class for this, and the target for each database implements it.[^PRI-831913] We call this an *affordance*, and what a target puts into it are its *specifics*. Such an interface is also known as a *service provider interface*. The code that runs SQL queries, for example, belongs to the SQL family. It needs finished SQL, such as the statement with `FOR UPDATE`, but may not import an adapter.[^POS-77339] So the family has an interface with the meaning "write this plan as a statement". The adapter of each SQL target implements it, and the family calls whichever adapter the application has given it.

[^PRI-831913]: **PRI-831913.** **The framework defines interfaces, and each target implements them** The framework defines interfaces for what differs between databases, and the target of each database implements them. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them)
[^POS-77339]: **POS-77339.** If inner code has to call something that is implemented further out, it must call it through an interface or an abstract base class that doesn't stand further out than the caller. *Scope:* Every such call, for example of an adapter by the code that runs SQL queries. The inner code never imports the implementation. If the inner code can describe the difference itself, it has a base class whose methods the outer code fills in, and no interface. *Explained in:* [Structures that recur in the code](packages-and-layering/recurring-structures.md#the-framework-calls-families-and-targets-only-through-interfaces)

The framework and the families never decide by the name of the database what to do.[^POS-28075] An `if (database === 'postgres')` would be quicker to write, but for each new database, somebody would have to change this place and all others like it. For the same reason, the framework has no field that only one target needs,[^POS-61820] and does no work that is a target's, such as writing SQL. Only two lists in it name databases or their packages: the one from which [`orm init`](command-line/setting-up-a-project.md) offers a choice, and the one with the version of each package in a release[^POS-19607].

[^POS-28075]: **POS-28075.** Shared code must call an interface that each target implements, and never ask which database it is working with. *Scope:* The framework and the families. Asking the adapter for the name of its database, and then deciding in the shared code, is the same mistake. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](databases.md), [Databases: Databases](databases.md#databases), [Databases: The framework and families contain nothing particular to one database](databases.md#the-framework-and-families-contain-nothing-particular-to-one-database)
[^POS-61820]: **POS-61820.** The framework's interface for data to which targets add kinds must have no field that only one target needs. *Scope:* Migration operations and the contract in memory, because the framework would otherwise have learned about a target. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Structures that recur in the code](packages-and-layering/recurring-structures.md#all-kinds-of-migration-operations-share-one-interface)
[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Scope:* All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Explained in:* [Glossary](../glossary.md#framework-component), [Principles](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Databases](databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Extensions](extensions.md#extensions)

An interface belongs to the most general place that has all the types that it mentions.[^POS-18041] The caller and the implementation both import it, so it can't be in PostgreSQL's packages. The one for writing statements can't be in the framework either, because it mentions a SQL plan, and the framework has no such thing. So it is in the SQL family ([ADR 185](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)).

[^POS-18041]: **POS-18041.** An interface that is implemented further out must stand in the innermost layer in which all types that it names are known. *Scope:* Every interface of this kind, wherever its implementations are. *Explained in:* [Structures that recur in the code](packages-and-layering/recurring-structures.md#the-framework-calls-families-and-targets-only-through-interfaces)

A special feature that only some databases have is a *[capability](../glossary.md#capability)*.[^POS-32218] The *[contract](../glossary.md#contract)* lists the ones that your application needs, and the framework and the families go by this list.[^POS-72939] For the call of the shop, these are `db.forUpdate` and `db.lockOf`, because the ORM client also names the table whose rows it locks.[^POS-67790] If they are listed, `forUpdate()` can be used, and the adapter writes it.

[^POS-32218]: **POS-32218.** Shared code must use an interface for what every database can do in its own way, and a capability for what only some databases can do. *Scope:* Differences in how SQL databases carry out what shared code asks for. Data types, operations and kinds of objects that only one database has are added by its target, and are no capabilities. Row locks need both: capabilities say whether a lock can be used, and the adapter writes it.
[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Scope:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Databases](databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-67790]: **POS-67790.** Each kind of row lock and each option of one must have a capability of its own. *Scope:* SQL databases, in the query builder and the ORM client, such as `db.forUpdate` and `db.lockSkipLocked`. In the ORM client, a lock always needs `db.lockOf` as well, because it names the table whose rows are to be locked. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#a-read-can-lock-its-rows-until-the-transaction-ends)

## In a family, each layer imports only from the layers before it

A *layer* is the code of a family that is responsible for one task.[^POS-83611] The SQL family has six.[^POS-23707] The first in this table is the innermost, and each one may import from itself and from those before it[^POS-54834]:

[^POS-83611]: **POS-83611.** The layer of code must say what the code is responsible for within the framework or a family. *Scope:* Code in the framework and in the families. Targets and extensions have no order of layers.
[^POS-23707]: **POS-23707.** The layers of the SQL family must be, from the innermost to the outermost: `core`, `authoring`, `tooling`, `lanes`, `runtime` and `family`. *Scope:* The SQL family. The framework and the MongoDB family have layers of their own.
[^POS-54834]: **POS-54834.** Code may import only from its own layer and from layers further in. *Scope:* Code within the framework and within a family. Code in a family may also import from the framework.

| Layer | What is in it |
| --- | --- |
| `core` | The form of a contract and of a schema for a SQL database. (This layer isn't the core of the framework.) |
| `authoring` | The code that makes a contract from your models |
| `tooling` | The code that writes the TypeScript types for a contract |
| `lanes` | Plans, and the query builder that makes them |
| `runtime` | The code that runs plans |
| `family` | The object through which the commands reach the code of this family[^POS-78168] |

[^POS-78168]: **POS-78168.** In the SQL family, `core` must say what a contract and a schema look like, `authoring` turn models into a contract, `tooling` supply what `contract.d.ts` contains, `lanes` turn queries into plans, `runtime` run plans, and `family` have the descriptor for the commands. *Scope:* All code in `packages/2-sql-family`. The ORM client is an extension above the family.

The order prevents circles: no chain of imports can lead from one layer through others back to it.[^POS-54834] It also keeps tasks apart. `forUpdate()` in the query builder can change a plan, but can't run it,[^POS-34264] because the code for that is further out.

[^POS-34264]: **POS-34264.** What builds plans must not run them. *Scope:* The query builder, raw SQL and every way to write queries that a package adds. The ORM client has a plan built and then gives it to the runtime. *Explained in:* [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)

The framework and the MongoDB family have layers of their own, with the same rule.[^POS-54834] The packages of a single database have none.[^POS-42543] They have an order, which their numbered folders show[^POS-79642] ([Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md)).

[^POS-42543]: **POS-42543.** Targets and extensions have no order of layers. *Scope:* All code in `packages/3-targets` and `packages/3-extensions`. The packages of one database are ordered by the numbers of their folders.
[^POS-79642]: **POS-79642.** All packages for one database must stand in one folder, and import only those of this folder that have a lower number. *Scope:* Every database in `packages/3-targets`, for the packages of its own database. A driver imports none of the others, although its number is higher. MariaDB's packages stand in the folder of MySQL and import MySQL's. Extensions for a single database stand elsewhere. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md), [Where the code of Prisma ORM is: All packages for one database are in one folder](packages-and-layering/where-the-code-stands.md#all-packages-for-one-database-are-in-one-folder)

## The commands and the client never import each other's code

Prisma ORM has two halves. The one with the commands is called the *[control plane](../glossary.md#plane)*, and the half in your application, the client, the *execution plane*. The commands work when you develop or deploy, for example when `prisma db migrate` changes a database.[^TRM-496231] The client runs the queries of your application.[^TRM-183473] What both need, such as the types of a contract, is in a small *shared plane*,[^POS-29810] which imports from neither[^POS-45441].

[^TRM-496231]: **TRM-496231.** **Control plane** The control plane is the code that works when an application is built or its database is changed: it reads and emits contracts, plans and runs migrations, and verifies databases. *Explained in:* [Glossary](../glossary.md#plane)
[^TRM-183473]: **TRM-183473.** **Execution plane** The execution plane is the code that works while the application runs: it validates the contract, and builds and runs queries. *Explained in:* [Glossary](../glossary.md#plane)
[^POS-29810]: **POS-29810.** The plane of code must say whether the code belongs to commands, to the running application, or to both. *Scope:* All code under `packages/`. The control plane has the code for commands, which emit a contract, and plan and run migrations. The execution plane builds and runs queries in the application. The shared plane has what both need. `architecture.config.json` calls the first two `migration` and `runtime`.
[^POS-45441]: **POS-45441.** The shared plane must import from neither the control plane nor the execution plane, and both may import from it. *Scope:* All code in the shared plane, such as the types of a contract and the code that validates one. *Explained in:* [Glossary](../glossary.md#plane), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)

The two are kept apart so that neither carries what only the other needs.[^POS-81935] A deployed application isn't meant to contain the code for migrations, and the commands aren't meant to contain the code that runs an application's queries[^POS-762780].

[^POS-81935]: **POS-81935.** The control plane and the execution plane must never import from each other. *Scope:* All code under `packages/`. So an application needn't carry the code for migrations. *Explained in:* [Glossary](../glossary.md#plane)
[^POS-762780]: **POS-762780.** A deployed application isn't meant to contain the code for migrations, and the commands aren't meant to contain the code that runs an application's queries. *Scope:* Every application and every command. This is what the two planes are kept apart for (POS-81935). A deployed application still loads the toolchain today (POS-46190).

What the two have to know of each other, they learn from the contract. It is normally a file, `contract.json`, and both read it without sharing the code that writes it.[^POS-72354] The two capabilities for the lock are listed there. When you run `prisma db sign`, the command compares this list with what PostgreSQL's target says about the version of the server, before it signs the database with the contract.[^POS-24456] The ORM client, inside the application, reads the same contract and offers `forUpdate()`[^POS-72939].

[^POS-72354]: **POS-72354.** What the execution plane needs from the control plane, it must get as data. *Scope:* All code that runs in an application, above all through `contract.json`. A client can also get the contract as the value that `defineContract` returns. *Explained in:* [Glossary](../glossary.md#plane)
[^POS-24456]: **POS-24456.** Every command that signs a database, verifies it or changes its schema for a contract must read the version of the database and check the capabilities that begin with `db.`. *Scope:* `db verify`, `db sign`, `db init`, `db update` and `db migrate`, on SQL databases. `db verify` fails if one is missing. `db migrate --dry-run` and `db verify --signature-only` don't check them. No setting turns the check off. *Explained in:* [Glossary](../glossary.md#capability), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

A part of a target that serves both halves, such as PostgreSQL's adapter, has a separate *entry point* for each, a path from which others import: `/control` for the commands and `/runtime` for the client.[^POS-35739] No file in it mixes the two[^POS-59468].

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Scope:* Target descriptors, adapters and drivers. *Explained in:* [Glossary](../glossary.md#plane), [Writing a command](command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Adding a database](databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)
[^POS-59468]: **POS-59468.** No module may mix code for the control plane with code for the execution plane. *Scope:* Every package that belongs to both planes. What both need stands in a module of the shared plane. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)

An import has to be allowed by the domain, the layer and the plane.[^POS-71404] This is what the three mean together for the query builder:

[^POS-71404]: **POS-71404.** An import must be allowed by the domain, the layer and the plane of the code. *Scope:* All code under `packages/`. Examples, integration tests and scripts are excepted.

| The query builder wants to import | Allowed? |
| --- | --- |
| the plan of a SQL query | Yes, it is in the same layer |
| the code that runs SQL queries | No, its layer is further out[^POS-54834] |
| the code that makes a contract from models in TypeScript | No, its layer is further in, but it belongs to the control plane[^POS-81935] |
| MongoDB's query builder | No, it belongs to another family[^POS-46731] |

## New code goes into the core only if it can't be built outside

What can be built outside the core isn't built into it, however many applications need it.[^PRI-852760] It goes into a family, the target of a database or an extension, or stays in the application's own code. Only what serves every database belongs to the framework[^POS-910639].

[^POS-910639]: **POS-910639.** The framework must contain only what serves every database. *Scope:* All code in `packages/1-framework`: its own work, such as the commands, and the interfaces that each target or family fills in (POS-97898). A helper that several targets call isn't one of these, even if every target uses it (POS-91310).

Two kinds of code are easily confused, because both serve several databases:

- **The framework's own code** does work of Prisma ORM's that is the same everywhere, such as the commands and the code that writes a contract to its files. The interfaces that each target or family fills in belong to the framework, too, if they mention nothing of a single family.[^POS-97898]
- **A helper that several targets share** does a part of each target's own work. No target fills it in. They only call it, for example to check whether a text is a decimal number. It isn't the framework's, even if every target uses it.[^POS-91310] Otherwise the framework, on which all other code rests, would grow with each function that is useful in two places.

[^POS-97898]: **POS-97898.** Code that several targets or families have in common may go into the framework only if each of them fills it in, such as an interface or a base class. *Scope:* What families and targets have in common. The framework also has code of its own that serves all databases, and others may use it, for example the commands, the code that writes a contract to its files, the calls of middleware, the parser for the Prisma Schema Language, and the basic helpers in its lowest layer.
[^POS-91310]: **POS-91310.** Code that several targets need, but none fills in, must stand beside the targets, in a package that depends on no database and no family. *Scope:* Also code that only targets of one family use so far, if it isn't tied to this family. For example the check whether a text is a decimal number. Code that only one family can use stays in that family. The folder is `packages/3-targets/0-shared`. *Explained in:* [Glossary](../glossary.md#type-implementation), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#3-targets0-shared-has-code-that-targets-of-any-family-can-use)

These questions, asked in this order, lead to the place for your code. The first one that you answer with yes decides[^POS-372418]:

[^POS-372418]: **POS-372418.** Where new code goes must be decided by the first of these that applies to it: it helps several targets with their work, it is a part of a family's data model or query language, one database brings it by itself, an extension or an application can provide it, or it is the same work for every database. *Scope:* All new code of Prisma ORM. In this order, it belongs beside the targets (POS-91310), in the family, in the target of the database, in an extension or the application (PRI-852760), and in the framework.

1. **Is it a helper for the work of several targets?** Then it goes into the package `@internal/type-implementations`, or into another one in the same folder, `packages/3-targets/0-shared`, beside the targets. Such a package imports nothing of a database or a family, but may use the framework's basic helpers.[^POS-91310] It belongs to the domain of the targets, although npm users get it inside `@prisma/orm-framework`, so that an application has only one copy of it.[^POS-76319] A function that checks the text of a date, for PostgreSQL and MySQL, belongs there, because it is about dates and not about SQL. A helper that only one family can use, such as one that builds SQL, stays in that family[^POS-78831] ([ADR 314](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).
2. **Is it a part of a family's data model or query language, such as a clause of a statement?** Then it goes into the family, and there into the layer that is responsible for it. This is so even if only one of our databases has it.[^POS-310496] PostgreSQL's lock `FOR KEY SHARE` is an example. The plan describes it, and the query builder offers it if the contract lists its capability. Only the text of the clause comes from PostgreSQL's adapter.
3. **Is it something that one database brings by itself, be it only from a certain version on, so that nobody has to install it there first?** Then its target gets it: how the database writes something, what its versions can do, and its own types, functions and kinds of objects, such as PostgreSQL's policies for row-level security or its functions for full-text search. This is so even if an extension could provide the same.[^POS-226973] The target is outside the core, so the core stays small all the same.
4. **Can an extension or an application provide it, without a change to Prisma ORM?** Then it becomes an extension, or stays in the application's own code.[^PRI-852760] This includes the support for what has to be installed in a database first, such as pgvector, or `citext`, a text type that PostgreSQL ships as an optional module. Our cache for the results of queries is an extension, too. This keeps the core small and stable, and nobody has to wait for us ([Principles](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it)).
5. **Is it work that is the same for every database?** Then it is the framework's own. A new command, for example, belongs to the framework's outermost layer, which is called `tooling` like that of a family, and to the control plane. What differs between databases, it leaves to the family and the target that the project's config names, and it imports neither[^POS-11368] ([Writing a command](command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database)).

[^POS-76319]: **POS-76319.** The code that several targets share must be published in `@prisma/orm-framework`. *Scope:* The code in `packages/3-targets/0-shared`, such as the logic for dates and decimal numbers. The package of every target depends on the framework, so there is one copy. *Explained in:* [Prisma ORM's npm packages](packages-and-layering/npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres), [What a published package contains](packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)
[^POS-78831]: **POS-78831.** Code that only one family can use must stay in that family. *Scope:* Code that several targets of the family need, for example what builds SQL expressions.
[^POS-310496]: **POS-310496.** What belongs to the data model or the query language of a family must be in the family, even if only one of its databases has it. *Scope:* Every family, for example PostgreSQL's lock `FOR KEY SHARE`: the plan describes it, and the query builder offers it if the contract lists its capability. Only the text of the clause comes from the adapter.
[^POS-226973]: **POS-226973.** What a database brings by itself, without anybody installing it there first, must be in its target, even if an extension could provide it. *Scope:* Every database, also for what only its newer versions have: how it writes something, what its versions can do, and its own types, functions and kinds of objects, such as policies for row-level security or functions for full-text search. What has to be installed first, such as pgvector or `citext`, belongs to an extension.
[^POS-11368]: **POS-11368.** The commands must contain no code for a family or a database, and call what the packages in the config bring. *Scope:* Every command. So their code imports nothing from a family, a target or the runtime. `orm init`, which runs before there is a config, calls the facade that the user has named. Only two lists name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Explained in:* [Command line](command-line.md#the-commands-contain-no-code-for-a-particular-database), [Writing a command](command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#the-framework-has-four-layers-foundation-core-authoring-and-tooling)

Within a family, code that several packages need goes into the innermost layer that uses it, so that all of them may import it.[^POS-85444] Which lock needs which capability is written down beside the lock in `lanes`, for example, because the query builder, the ORM client and the adapter all have to know it.[^POS-56995] If no layer suits all of them, the code has to be divided differently. An import in the wrong direction is no way out[^POS-55965].

[^POS-85444]: **POS-85444.** Code that several packages of a family need must stand in the innermost layer in which it is used, or in one further in. *Scope:* Every family.
[^POS-56995]: **POS-56995.** Which capability belongs to which row lock must be written only once, in the SQL family. *Scope:* The query builder, the ORM client and PostgreSQL's adapter, which all read it there.
[^POS-55965]: **POS-55965.** If no layer is right for all code that needs something, the code must be divided differently, and the rule for imports must not be broken. *Scope:* Every family and the framework.

A whole new database needs a target, and a family as well if its data model or query language is new.[^POS-75993] Suppose that you want to use Prisma ORM with CockroachDB, which resembles PostgreSQL. You write a target that extends PostgreSQL's and replaces what is different.[^POS-84975] The lock in the plan and `forUpdate()` are there already ([Databases](databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family)).

[^POS-84975]: **POS-84975.** Support for a further database must be built on the platform packages. *Scope:* Every database whose support is written outside Prisma's repository. A target in the repository consists of internal packages. If the database is like one that has a target, the new target extends that one. *Explained in:* [Prisma ORM's npm packages](packages-and-layering/npm-packages.md#an-extension-is-built-on-the-platform-packages-not-on-a-facade)

The framework or a family changes for a new database only if this one differs in a way that nobody has met before. As long as all databases do something in the same way, the framework or the family simply does it. If a new database does it in another way, this place first needs an interface, which each target then implements[^POS-596063].

[^POS-596063]: **POS-596063.** The framework or a family should get an interface for a difference between databases only when a database really does it in another way, and until then do it directly. *Scope:* All shared code. Once there is such a database, each target implements the interface.

## Internal packages are published together in a few larger ones

The small packages on this page are internal, and nobody can install them.[^POS-19733] We publish fewer and larger ones, most of them put together from the internal ones. So an internal package can be moved, and nobody outside has to change an import.[^POS-15372] The shop imports its client from `@prisma/orm-postgres`, and never learns that `forUpdate()` has five parts[^POS-46241] ([Prisma ORM's npm packages](packages-and-layering/npm-packages.md)).

[^POS-19733]: **POS-19733.** An internal package must not be published on npm: its code gets there only as a part of a published package. *Scope:* Every package outside `packages/9-public`.
[^POS-15372]: **POS-15372.** Moving an internal package must not change what applications and extensions import. *Scope:* Every internal package. What others need of it has entry points in a published package.
[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Scope:* Every database, for example `@prisma/orm-mysql`. *Explained in:* [Glossary](../glossary.md#facade), [Databases](databases.md#you-usually-import-one-package-such-as-prismaorm-mysql), [Adding a database: Adding a database](databases/adding-a-database.md#adding-a-database), [Adding a database: Applications usually import Prisma ORM from your facade](databases/adding-a-database.md#applications-usually-import-prisma-orm-from-your-facade), [Prisma ORM's npm packages](packages-and-layering/npm-packages.md#prisma-orms-npm-packages)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Prisma ORM's npm packages](packages-and-layering/npm-packages.md): Which npm packages Prisma ORM consists of, and why an application lists some that its code hardly ever imports: the package that it imports for its database, the platform packages beneath it, why there may be only one copy of each, peer dependencies, which releases work together, and on which packages an extension is built. For example: an extension that Prisma publishes works with later releases if it uses only what is Generally Available. What a package offers under its entry points is explained on "What a published package contains", and how long a version is supported on "Versions and support".
- [What a published package contains](packages-and-layering/published-packages.md): Which paths and names a published package of Prisma ORM offers, why only a facade passes on names of other packages, why each internal package is published in a single place, how an application replaces a part such as the adapter, how extensions for PostgreSQL's own modules are published, and how a published name is replaced. For example: a name that nothing outside its package uses isn't published. Which packages there are, and why an application lists them, is explained on Prisma ORM's npm packages.
- [Structures that recur in the code](packages-and-layering/recurring-structures.md): Six structures in which much of Prisma ORM's code is written: interfaces that are implemented further out, data that framework, family and target define together, interfaces to which packages add types, services behind an interface, immutable classes with a visitor, and data whose JSON is authoritative. For each, which problem it solves, when it is used and when not, and which mistakes undo it. For example: users of a service never see its class, while the nodes of a query's tree are classes that everybody sees.
- [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md): The folders of Prisma ORM's repository: what each layer of the framework, of SQL and of MongoDB is responsible for, how the packages of one database are ordered, where code goes that several targets share, how a package serves both planes, and how internal packages are named. For example: the facade of a database may import its target descriptor, its adapter and its driver. Why the code is divided like this is explained on Packages and layering.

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
