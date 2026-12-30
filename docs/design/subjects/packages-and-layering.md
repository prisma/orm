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

An import has to be allowed by all three.[^POS-71404] So the code for SQL databases uses none of the code for MongoDB, and a change for one of them can't break the other, unless it is made in the framework or in the code that several targets share.[^POS-46731]

On npm, there are far fewer packages, and most of these *published packages* are put together from internal ones. An application imports from one for its database, such as `@prisma/orm-postgres`.[^POS-46241] Whoever writes an extension builds on others, which contain the framework, a family or a target.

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

The second question is whether the code is optional. **The extensions domain** has what is built on top of the others, and what they work without, whatever it knows about databases.[^POS-98149] The package for pgvector stands here, which adds vector search to PostgreSQL. So does the ORM client for SQL databases, because an application can use the query builder alone[^POS-35435][^POS-89531] ([ADR 015](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)).

The framework imports from none of the others.[^POS-25005] A family imports only from the framework, and never from another family.[^POS-46731] Targets import from the framework and from families, and extensions from every domain[^POS-10044] ([ADR 140](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)):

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

In an early version, the code for writing contracts, the query builder and the ORM stood in one package. A change to one could break any other, and the code that runs queries was tied to SQL. Now the division limits how far a change reaches. The family for MongoDB was added without touching the packages for SQL, whose form it follows. The price is that the families repeat some patterns, because they can't share code directly,[^POS-36192] and that there are many packages to build and keep in step.

The core of the framework is kept small, because all other parts rest on it.[^POS-68321] This is the principle [Thin core, fat targets](../principles.md#thin-core-fat-targets-the-core-stays-small-and-what-is-specific-to-a-database-is-in-its-target).

## The framework and each family have layers, and imports lead only inwards

A *layer* is the code with one responsibility. The SQL family has these layers, from the innermost to the outermost:

- `core`: what a contract for SQL and the schema of a SQL database look like.[^POS-23707] The *[contract](../glossary.md#contract)* is the file that describes the data that the application needs
- `authoring`: how the models that a user writes become a contract
- `tooling`: what `contract.d.ts`, the file with the types of a contract, contains for SQL
- `lanes`: how queries become plans. A *lane* is a way to write a query, such as the query builder
- `runtime`: how plans are run
- `family`: the family's descriptor, an object through which the commands get what the family supplies[^POS-78168]

Apart from the framework, code in the family imports from its own layer and from layers further in, but never from one further out.[^POS-54834] The framework and the MongoDB family have layers of their own, with the same rule. So no chain of imports can lead from one layer through others back to it.[^POS-54834] The numbers of the folders show the order: code in `4-lanes` doesn't import from `5-runtime`.[^POS-76249]

For targets and extensions, there is no order of layers.[^POS-42543] The packages for one database stand in one folder and are numbered instead, and each imports only those of the folder that have a lower number.[^POS-79642] The adapter imports the target descriptor, and the driver imports neither of the two.[^POS-54921] They are separate packages, so that an application can replace one of them.[^POS-67725] MariaDB's packages stand in the folder of MySQL, because they are built on MySQL's[^POS-33433] ([ADR 278](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md)). [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md) shows the folders.

`forUpdate()` of the query builder stands in the layer `lanes`, like the plan that it changes. It can add a lock to a plan, but can't run the plan, because the code for that is in a layer further out.[^POS-34264]

## The control plane and the execution plane never import from each other

Commands and queries belong to two planes. The *control plane* has the code for commands, which emit a contract, and plan and run migrations. The *execution plane* builds and runs queries inside the application. They are kept apart so that an application needn't carry the code for migrations.[^POS-81935] What the execution plane needs from the control plane, it gets as data, above all as `contract.json`, the emitted contract.[^POS-72354]

What both need is in the *shared plane*, such as the types of a contract and the code that validates one. The shared plane imports from neither of the two, so both can use it.[^POS-45441]

Some packages belong to both planes. An adapter, for example, has a separate *entry point* for each, which is a path from which others can import: `/control` for commands and `/runtime` for the application.[^POS-35739] No module in it mixes the two.[^POS-59468] This is also why most extensions are named twice, in `prisma.config.ts` and in the client ([Extensions](extensions.md#a-team-adds-an-extension-by-naming-it-in-the-config-and-in-the-client)).

For row locks, the two planes meet in the contract. The team lists there which capabilities the application requires, among them `db.forUpdate`. `db sign`, a command, compares this list with what the PostgreSQL target says about the version of the database. The query builder, in the application, doesn't import from the target.[^POS-72939] It reads only the contract, and offers `forUpdate()` if `db.forUpdate` is listed there.

Here is what domain, layer and plane mean together for the query builder:

| The query builder wants to import | Allowed? |
| --- | --- |
| the plan of a SQL query | Yes: it stands in the same layer |
| the code that runs SQL queries | No: its layer is further out |
| the TypeScript builder for contracts | No: its layer is further in, but it belongs to the control plane |
| MongoDB's query builder | No: it belongs to another family |

## Shared code belongs in an inner layer, or beside the targets that need it

Within a family, code that several packages need stands in the innermost layer in which it is used, or in one further in.[^POS-85444] If no layer is right for all who need it, the code is divided in the wrong way, and it is the division that has to change.[^POS-55965]

Families and targets also have code in common. It goes into the framework if it is an *affordance*: something that each of them fills in, such as an interface or a base class.[^POS-97898] Some code is needed by several targets, but filled in by none, such as the check whether a text is a decimal number. If the framework took in such code, its core would grow with it. Therefore this check stands beside the targets, in a package that depends on no database and no family.[^POS-91310] Code that only one family can use stays in that family[^POS-78831] ([ADR 314](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).

Each kind of row lock and each option has a capability of its own.[^POS-67790] In the query builder, `forUpdate()` needs `db.forUpdate`, and with the option `skipLocked` also `db.lockSkipLocked`. In the ORM client, it always needs `db.lockOf` as well, because the ORM client names the table whose rows are to be locked. The query builder, the ORM client and PostgreSQL's adapter have to know which capability belongs to what. So this is written once, in the SQL family, beside the lock in the plan.[^POS-56995] All three may import from there, and the framework needs to know nothing of it.

## The framework and the families call targets through interfaces

The code that runs SQL queries stands in the SQL family, and needs the SQL text from an adapter. It can't import one, because adapters belong to targets, which a family may not import. So the family defines an interface, which says "write this plan as a statement", and the adapter of each SQL target implements it.[^POS-77339] The code that runs queries calls the adapter by this interface, and doesn't know for which database it is.[^POS-28075] Both sides import the interface, and the family imports no adapter. An interface that is called on one side and implemented on the other is known as a *service provider interface*, or SPI.

The place of an interface follows from the types that it names, and not from who implements it. It stands in the innermost layer in which these types are known[^POS-18041] ([ADR 185](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)). The framework has a general interface for adapters, which names no query. The one that writes statements names the plan for SQL. So it stands in the SQL family, in `lanes`, beside the plan.

Such an interface is for something that every database can do in its own way.[^POS-32218] If only some databases can do it, there is a capability, and the code that builds a query reads in the contract whether it is listed ([Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call)). Row locks need both: capabilities decide whether `forUpdate()` can be used, and the adapter writes it. [Structures that recur in the code](packages-and-layering/recurring-structures.md) says more on interfaces, and describes five other structures.

## In CI, `pnpm lint:deps` checks imports against domain, layer and plane

The domain, the layer and the plane of the code are written down in one file, `architecture.config.json`.[^POS-97040] An entry names a folder or a file, and says what applies to the code there:

```json
{ "glob": "packages/2-sql-family/1-core/**", "domain": "sql", "layer": "core", "plane": "shared" }
```

The file calls the control plane `migration` and the execution plane `runtime`. A package that belongs to both planes has several entries, one for each part.[^POS-35433]

The command `pnpm lint:deps` compares the imports within an internal package with these entries.[^POS-10994] In PostgreSQL's adapter, for example, a module for commands may not import one for the application. Between the packages of a database, the command compares the imports with the numbers of the folders. The command also fails if a source file of a package has no entry or more than one,[^POS-35433] so somebody who adds a package has to decide where it belongs. For targets and extensions, an entry has a layer, too, but it restricts nothing. Examples, integration tests and scripts use code from many layers. They have no entries, and the rules don't apply to them.[^POS-22959]

## Prisma publishes some packages for applications, and others for authors of extensions

An internal package can't be installed. Its code reaches npm only as a part of a published package.[^POS-19733] What others need of it has entry points there, such as `@prisma/orm-family-sql/runtime`. So internal packages can be moved without changing what others import.[^POS-15372]

| Published packages | What is in them | Meant for |
| --- | --- | --- |
| *[Facades](../glossary.md#facade)*, one for each database, such as `@prisma/orm-postgres` | the parts for this database, put together | applications |
| Extensions, such as `@prisma/orm-extension-pgvector` | what only some applications need | applications |
| Library integrations, such as `@prisma/orm-better-auth` | the connection of another library to the application's client | applications |
| *[Platform packages](../glossary.md#platform-package)*: `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-…`, `@prisma/orm-target-…` | the framework, the families and the targets | authors of extensions |

[^POS-94291]

The framework is published as two packages.[^POS-58908] Its layer `tooling`, with the commands, is `@prisma/orm-toolchain`, and needs large libraries for its work. The aim is that a deployed application doesn't load these.[^POS-46190]

What is Generally Available in a package is promised until the next major version. So a package publishes a name only for a reason, usually because something outside it uses the name.[^POS-51697] [What a published package contains](packages-and-layering/published-packages.md) lists these reasons ([ADR 242](../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)).

Of the five parts of row locks, the lock in the plan, the query builder and the ORM client are published in `@prisma/orm-family-sql`, and PostgreSQL's two in `@prisma/orm-target-postgres`. So the ORM client is published together with the family, although it belongs to the extensions domain.[^POS-33629]

## An application imports Prisma ORM from one package for its database, such as `@prisma/orm-postgres`

This package is called the *facade* of the database. It connects the framework, the family, the target descriptor, the adapter and the driver, and offers what the code of an application needs from them.[^POS-85051] Extensions and library integrations are imported from their own packages.[^POS-18800] Files that Prisma ORM generates in the application import from the facade and the extensions, too.[^POS-37223] So the shop imports its client from one place, and doesn't see that `forUpdate()` has five parts:

```ts
import postgres from '@prisma/orm-postgres/runtime';

export const db = postgres({ contract, url });
```

An application imports from a platform package only in three cases:[^POS-49155] in `prisma.config.ts`, for a setting that the facade doesn't offer; in code that does the work of an extension; and if the team [replaces a part, such as the adapter, by its own](packages-and-layering/published-packages.md#an-application-with-its-own-adapter-imports-platform-packages-instead-of-the-facade). Whatever else an application uses, the facade has to offer.[^POS-85051]

## An extension is built on the platform packages

An author chooses from the platform packages by what the extension does.[^POS-73945] The one for pgvector uses the framework, the SQL family and the PostgreSQL target package. Prisma ORM's cache works with every database, and uses only the framework. These packages are the same for Prisma's own extensions and for those of others.[^POS-28688] Only the extension for Supabase is built on a facade, because it extends the client that PostgreSQL's facade creates[^POS-29262] ([Writing an extension](extensions/writing-an-extension.md#an-extension-lists-prisma-orms-packages-as-peer-dependencies)).

Support for a further database is built on platform packages, too.[^POS-84975] Suppose that a company wants to support CockroachDB, which has row locks like those of PostgreSQL. It writes a target that extends PostgreSQL's, and that says which capabilities CockroachDB has. Only [what differs](databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family) has to be written. The lock in the plan and `forUpdate()` are there already. So nothing has to be changed in the framework or the family.[^POS-75993]

## Prisma ORM's packages are peer dependencies, so an application has one copy of each

When the framework creates a value of a data type, such as the default value of a `vector` column, it marks the value. Only the same copy of the framework can read this mark.[^POS-42555] If an application has two copies, one refuses such values of the other, and the error doesn't show the cause. This could happen if an extension brought a copy of its own.

So the packages that an application installs name each other as *peer dependencies*:[^POS-68539] a package doesn't bring the others, but uses those that the application has installed. The application therefore lists the facade and all packages that the facade needs in its `package.json`, although its code hardly imports from these.[^POS-13140] `prisma orm init` writes these lines[^POS-96567] ([ADR 329](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)). For the same reason, the code of an internal package is published in only one package.[^POS-79974] The facade only refers to the platform packages, and has no copy of their code.[^POS-92443]

This is about a single application. In a monorepo with applications on different releases of Prisma ORM, npm and one mode of Bun can still install two copies for one of them. Such applications should stay on one release, or use another package manager or mode.[^POS-10541]

## All packages of a release share a release number, such as 8.4

Release 8.4 publishes all these packages as `8.4.…`, whether or not they have changed.[^POS-87437] So packages belong together if they have the same release number. The rest of the version belongs to each package, and shows its *[maturity level](../glossary.md#maturity-level)*, as in `8.4.0-ea.0` for Early Access.[^POS-23805] So the support for each database can become Generally Available at its own time[^POS-19142] ([Versions and support](../../oss/versioning.md)).

A facade and the platform packages accept each other only from the same release, because they are tested together.[^POS-96835] An extension that uses only what is Generally Available also accepts later releases of the same major version.[^POS-14562] So the shop can update to 8.4, and keep an extension that was made for 8.3.

All these packages are called `@prisma/orm-…`.[^POS-31891] A facade is named after its database alone, and a library integration after its library.[^POS-38641] Most of the others say what they are, by `family`, `target` or `extension` in the name. A package by somebody else should be called `prisma-orm-<name>`, such as `prisma-orm-cockroachdb`, or `@scope/prisma-orm-<name>` in a scope of its own[^POS-22979] ([ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).
