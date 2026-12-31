---
type: Subject Page
title: "Packages and layering"
description: "How the code of Prisma ORM is divided so that a new database seldom needs a change to the framework: which code serves all databases and which a single one, what may import what, how the framework calls a family or a target, and where new code goes. For example: the commands and the client never import each other's code. Which packages are published on npm is explained on \"Prisma ORM's npm packages\", and what the code for one database consists of on \"Databases\"."
x-belongs-to: /design/overview.md
---

# Packages and layering

The code of Prisma ORM is divided into many small packages: some serve every database, and each database has others of its own. The packages for a database may import those that serve every database, and are never imported by them, so you can usually add a database without changing the framework.

The packages that serve every database are called the *framework*. It consists of a small *core*, which defines contracts and plans, brings a query to its result and keeps to the rules that you have set for a database, and of the tools around it, such as the command line. What is particular to PostgreSQL, such as its SQL, its types and how its tables are changed, is in its *[target](../glossary.md#target)*, and MySQL has one of its own. What the two have in common, because both are SQL databases, is in a *[family](../glossary.md#family)* between the framework and the targets.

This division is Prisma ORM's principle of a [thin core and fat targets](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), put into practice. If you add a database, you write packages for it. As a rule, you needn't change the framework, and needn't wait for us.

CI checks a part of the rules on this page. It checks every import from one file to another within the same internal package. Between packages, it checks only three things: that the framework names no internal *target package*, such as `@internal/target-postgres`, that no database depends on another, except MariaDB on MySQL, and that the packages of one database import each other in the right order. All other rules for imports between packages rest on you and on whoever reviews your code ([Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md)).

The example on this page is a lock on a row. A shop has one unit of a product left, and two customers buy it at the same moment. If both transactions read the product with `forUpdate()`, the first one locks the row, and the second waits until the first has ended. It then reads that none is left:

```ts
const product = await tx.orm.public.Product.where({ id: productId }).forUpdate().first();
```

On PostgreSQL, this adds the clause `FOR UPDATE` to the `SELECT`. SQLite has no such clause.

## Each database has packages of its own, around a framework that serves them all

The framework, the families, the targets and the extensions are kept apart. The file in which this is recorded calls such a group a *domain*, which has nothing to do with the domain of your application:

- **The framework** serves every database.
- **A family** serves the databases that have the same data model and query language. There are two, each a domain of its own: one for SQL and one for MongoDB. What PostgreSQL and SQLite have in common, such as tables and rows, is written only once, in the SQL family.
- **A target** is the support for a single database, such as PostgreSQL. All targets form one domain.
- **[Extensions](../glossary.md#extension)** are optional. They are built on top of the others, which work without them. One of them is the package for pgvector, which adds vector search to PostgreSQL.

The ORM client for SQL databases is an extension, too, because an application can do without it. It is an internal package of its own above the SQL family, and nothing in the family may depend on it. The application can write its queries with the *query builder* instead, which puts a SQL statement together in TypeScript ([ADR 015](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)). The package that an application imports for its SQL database offers both.

A feature such as the lock is spread over several domains, so that only the last pieces belong to PostgreSQL. The ORM client first describes the statement in a value, the *[plan](../glossary.md#plan)*: read this product, and lock its row. Then a part of PostgreSQL's target, the *[adapter](../glossary.md#adapter)*, writes the SQL from the plan. Five packages have a share in this:

| What it does | Internal package | Domain |
| --- | --- | --- |
| Describes a lock in the plan | `@internal/sql-relational-core` | SQL family |
| Offers `forUpdate()` in the query builder | `@internal/sql-builder` | SQL family |
| Offers `forUpdate()` in the ORM client | `@internal/sql-orm-client` | extensions |
| Lists what each version of PostgreSQL can do, among other things lock rows | `@internal/target-postgres` | targets |
| Writes `FOR UPDATE` | `@internal/adapter-postgres` | targets |

The SQL family describes the lock in words that belong to no single database: what is locked, and what to do if somebody else holds the lock. Only PostgreSQL's adapter knows that PostgreSQL calls this `FOR UPDATE`. The framework has no share in it ([ADR 261](../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL,%20with%20one%20capability%20per%20strength%20or%20option.md)).

## A target imports from the framework and from its family, such as SQL, and neither imports from a target

The framework imports from no other domain. A family imports only from the framework, and never from another family. A target imports from the framework and the families, and an extension from every domain. A target may also build on another one of its family, as MariaDB's does on MySQL's ([ADR 140](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)).

```mermaid
flowchart RL
  E["Extensions"] --> T["Targets"] --> F["Families: SQL, MongoDB"] --> W["Framework"]
```

The diagram shows only the shortest arrows. An extension may also import directly from a family, for example.

These rules limit how far a change can reach. As long as you change neither the framework nor what several targets share, a change for MongoDB can't break SQL. When MongoDB was added, no package for SQL had to be touched.

They also have a price. The two families may not share code directly, so they repeat some patterns, and there are many packages to keep in step.

## The framework and the families define interfaces, and the target for each database implements them

If the framework or a family needs something that differs between databases, it defines an interface or a class for this, and the target for each database implements it. We call this an *affordance*, and what a target puts into it are its *specifics*. Such an interface is also known as a *service provider interface*. The code that runs SQL queries, for example, belongs to the SQL family. It needs finished SQL, such as the statement with `FOR UPDATE`, but may not import an adapter. So the family has an interface with the meaning "write this plan as a statement". The adapter of each SQL target implements it, and the family calls whichever adapter the application has given it.

The framework and the families never decide by the name of the database what to do. An `if (database === 'postgres')` would be quicker to write, but for each new database, somebody would have to change this place and all others like it. For the same reason, the framework has no field that only one target needs, and does no work that is a target's, such as writing SQL. Only two lists in it name databases or their packages: the one from which [`orm init`](command-line/setting-up-a-project.md) offers a choice, and the one with the version of each package in a release.

An interface belongs to the most general place that has all the types that it mentions. The caller and the implementation both import it, so it can't be in PostgreSQL's packages. The one for writing statements can't be in the framework either, because it mentions a SQL plan, and the framework has no such thing. So it is in the SQL family ([ADR 185](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)).

A special feature that only some databases have is a *[capability](../glossary.md#capability)*. The *[contract](../glossary.md#contract)* lists the ones that your application needs, and the framework and the families go by this list. For the call of the shop, these are `db.forUpdate` and `db.lockOf`, because the ORM client also names the table whose rows it locks. If they are listed, `forUpdate()` can be used, and the adapter writes it.

## A family is divided into layers, and of these, each imports only itself and those before it

A *layer* is the code of a family that is responsible for one task. The SQL family has six. The first in this table is the innermost, and each one may import from itself and from those before it:

| Layer | What is in it |
| --- | --- |
| `core` | The form of a contract and of a schema for a SQL database. (This layer isn't the core of the framework.) |
| `authoring` | The code that makes a contract from your models |
| `tooling` | The code that writes the TypeScript types for a contract |
| `lanes` | Plans, and the query builder that makes them |
| `runtime` | The code that runs plans |
| `family` | The object through which the commands reach the code of this family |

The order prevents circles: no chain of imports can lead from one layer through others back to it. It also keeps tasks apart. `forUpdate()` in the query builder can change a plan, but can't run it, because the code for that is further out.

The framework and the MongoDB family have layers of their own, with the same rule. The packages of a single database have none. They have an order, which their numbered folders show ([Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md)).

## The commands and the client are two halves of Prisma ORM, and neither imports the other's code

The half with the commands is called the *[control plane](../glossary.md#plane)*, and the half in your application, the client, the *execution plane*. The commands work when you develop or deploy, for example when `prisma db migrate` changes a database. The client runs the queries of your application. What both need, such as the types of a contract, is in a small *shared plane*, which imports from neither.

The two are kept apart so that neither carries what only the other needs. A deployed application isn't meant to contain the code for migrations, and the commands aren't meant to contain the code that runs an application's queries.

What the two have to know of each other, they learn from the contract. It is normally a file, `contract.json`, and both read it without sharing the code that writes it. The two capabilities for the lock are listed there. When you run `prisma db sign`, the command compares this list with what PostgreSQL's target says about the version of the server, before it signs the database with the contract. The ORM client, inside the application, reads the same contract and offers `forUpdate()`.

A part of a target that serves both halves, such as PostgreSQL's adapter, has a separate *entry point* for each, a path from which others import: `/control` for the commands and `/runtime` for the client. No file in it mixes the two.

An import has to be allowed by the domain, the layer and the plane. This is what the three mean together for the query builder:

| The query builder wants to import | Allowed? |
| --- | --- |
| the plan of a SQL query | Yes, it is in the same layer |
| the code that runs SQL queries | No, its layer is further out |
| the code that makes a contract from models in TypeScript | No, its layer is further in, but it belongs to the control plane |
| MongoDB's query builder | No, it belongs to another family |

## New code goes into the core only if it can't be built outside

What can be built outside the core isn't built into it, however many applications need it. It goes into a family, the target of a database or an extension, or stays in the application's own code. Only what serves every database belongs to the framework.

Two kinds of code are easily confused, because both serve several databases:

- **The framework's own code** does work of Prisma ORM's that is the same everywhere, such as the commands and the code that writes a contract to its files. The interfaces that each target or family fills in belong to the framework, too, if they mention nothing of a single family.
- **A helper that several targets share** does a part of each target's own work. No target fills it in. They only call it, for example to check whether a text is a decimal number. It isn't the framework's, even if every target uses it. Otherwise the framework, on which all other code rests, would grow with each function that is useful in two places.

These questions, asked in this order, lead to the place for your code. The first one that you answer with yes decides:

1. **Is it a helper for the work of several targets?** Then it goes into the package `@internal/type-implementations`, or into another one in the same folder, `packages/3-targets/0-shared`, beside the targets. Such a package imports nothing of a database or a family, but may use the framework's basic helpers. It belongs to the domain of the targets, although npm users get it inside `@prisma/orm-framework`, so that an application has only one copy of it. A function that checks the text of a date, for PostgreSQL and MySQL, belongs there, because it is about dates and not about SQL. A helper that only one family can use, such as one that builds SQL, stays in that family ([ADR 314](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).
2. **Is it a part of a family's data model or query language, such as a clause of a statement?** Then it goes into the family, and there into the layer that is responsible for it. This is so even if only one of our databases has it. PostgreSQL's lock `FOR KEY SHARE` is an example. The plan describes it, and the query builder offers it if the contract lists its capability. Only the text of the clause comes from PostgreSQL's adapter.
3. **Is it something that one database brings by itself, be it only from a certain version on, so that nobody has to install it there first?** Then its target gets it: how the database writes something, what its versions can do, and its own types, functions and kinds of objects, such as PostgreSQL's policies for row-level security or its functions for full-text search. This is so even if an extension could provide the same. The target is outside the core, so the core stays small all the same.
4. **Can an extension or an application provide it, without a change to Prisma ORM?** Then it becomes an extension, or stays in the application's own code. This includes the support for what has to be installed in a database first, such as pgvector, or `citext`, a text type that PostgreSQL ships as an optional module. Our cache for the results of queries is an extension, too. This keeps the core small and stable, and nobody has to wait for us ([Principles](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it)).
5. **Is it work that is the same for every database?** Then it is the framework's own. A new command, for example, belongs to the framework's outermost layer, which is called `tooling` like that of a family, and to the control plane. What differs between databases, it leaves to the family and the target that the project's config names, and it imports neither ([Writing a command](command-line/writing-a-command.md#what-differs-between-databases-belongs-in-a-family-or-a-target-and-not-in-a-command)).

Within a family, code that several packages need goes into the innermost layer that uses it, so that all of them may import it. Which lock needs which capability is written down beside the lock in `lanes`, for example, because the query builder, the ORM client and the adapter all have to know it. If no layer suits all of them, the code has to be divided differently. An import in the wrong direction is no way out.

A whole new database needs a target, and a family as well if its data model or query language is new. Suppose that you want to use Prisma ORM with CockroachDB, which resembles PostgreSQL. You write a target that extends PostgreSQL's and replaces what is different. The lock in the plan and `forUpdate()` are there already ([Databases](databases.md#support-for-another-database-needs-a-new-target-and-sometimes-a-new-family)).

The framework or a family changes for a new database only if this one differs in a way that nobody has met before. As long as all databases do something in the same way, the framework or the family simply does it. If a new database does it in another way, this place first needs an interface, which each target then implements.

## The internal packages are published as parts of a few larger npm packages

The small packages on this page are internal, and nobody can install them. We publish fewer and larger ones, most of them put together from the internal ones. So an internal package can be moved, and nobody outside has to change an import. The shop imports its client from `@prisma/orm-postgres`, and never learns that `forUpdate()` has five parts ([Prisma ORM's npm packages](packages-and-layering/npm-packages.md)).
