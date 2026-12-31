---
type: Subject Page
title: "Where the code of Prisma ORM is"
description: "The folders of Prisma ORM's repository: what each layer of the framework, of SQL and of MongoDB is responsible for, how the packages of one database are ordered, where code goes that several targets share, how a package serves both planes, and how internal packages are named. For example: the facade of a database may import its target descriptor, its adapter and its driver. Why the code is divided like this is explained on Packages and layering."
x-presents: [POS-79642]
x-belongs-to: /design/subjects/packages-and-layering.md
---

# Where the code of Prisma ORM is

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

The code of Prisma ORM is in the folder `packages/`, which has one folder each for the framework, the SQL family, the MongoDB family, the databases, the extensions and the published packages. This page says what is in each of them.

[Packages and layering](../packages-and-layering.md) explains the terms *domain*, *layer* and *plane*, and why imports between them are restricted.[^POS-63568]

[^POS-63568]: **POS-63568.** The domain of code must say which databases it is for: all, those of one family, or a single one. *Scope:* All code under `packages/`. What is optional and built on top of the others is in the extensions domain, whatever it knows about databases. Code that several targets share is in the targets domain. *Explained in:* [Packages and layering](../packages-and-layering.md#each-database-has-packages-of-its-own-around-one-framework)

## Code never imports from folders with a higher number

Code may import from the folders beside its own that have a lower number, if the planes of the two allow it, and with one exception, the drivers.[^POS-54921] It never imports from one with a higher number:[^POS-76249]

[^POS-54921]: **POS-54921.** A driver must not import the target descriptor or the adapter, and the adapter may import the target descriptor. *Scope:* Every database in `packages/3-targets`.
[^POS-76249]: **POS-76249.** The numbers of the folders must show the order: code imports from a folder with a lower number, and not from one with a higher number. *Scope:* Folders that stand in the same folder, if the planes of the two allow it. Extensions may import from targets although both have the number 3, and a driver imports nothing from the lower folders of its database (POS-54921).

```text
packages/
  1-framework/      the framework
  2-sql-family/     the SQL family
  2-mongo-family/   the MongoDB family
  3-targets/        one folder for each database, and one for code that several targets share
  3-extensions/     the extensions
  9-public/         the published packages, and nothing else
```

[^POS-39265] [^POS-79642] [^POS-91310]

[^POS-39265]: **POS-39265.** `packages/9-public` must contain all published packages, and nothing else. *Scope:* Every package. One outside of this folder can't be published.
[^POS-79642]: **POS-79642.** All packages for one database must stand in one folder, and import only those of this folder that have a lower number. *Scope:* Every database in `packages/3-targets`, for the packages of its own database. A driver imports none of the others, although its number is higher. MariaDB's packages stand in the folder of MySQL and import MySQL's. Extensions for a single database stand elsewhere. *Explained in:* [Packages and layering](../packages-and-layering.md#in-a-family-each-layer-imports-only-from-the-layers-before-it)
[^POS-91310]: **POS-91310.** Code that several targets need, but none fills in, must stand beside the targets, in a package that depends on no database and no family. *Scope:* Also code that only targets of one family use so far, if it isn't tied to this family. For example the check whether a text is a decimal number. Code that only one family can use stays in that family. The folder is `packages/3-targets/0-shared`. *Explained in:* [Glossary](../../glossary.md#type-implementation), [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)

The folders with the repository's own tools are left out here.

Only folders with the same parent are compared.[^POS-76249] So `4-lanes` in the SQL family says nothing about `2-adapter` of PostgreSQL. The two families have the same number, because neither may import from the other.[^POS-46731] Extensions may import from targets although both have the number 3.[^POS-10044] A [driver](#all-packages-for-one-database-are-in-one-folder) imports nothing from the lower folders of its database.[^POS-54921]

[^POS-46731]: **POS-46731.** A family may import only from the framework, and never from another family, a target or an extension. *Scope:* Every family, so that a change for the one can't break the other, as long as neither the framework nor what several targets share is changed. *Explained in:* [Packages and layering: The framework and the families never import from a target](../packages-and-layering.md#the-framework-and-the-families-never-import-from-a-target), [Packages and layering: The commands and the client never import each other's code](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-10044]: **POS-10044.** Targets may import only from the framework, the families and their own domain, and extensions from every domain. *Scope:* Every target and every extension. Within the targets domain, a package may import the code that several targets share, and packages of its own database with a lower number. In Prisma's repository, only MariaDB's packages may import those of another database, MySQL. A target from somebody else may build on another target of its family. The facades of SQL databases also contain the ORM client, which belongs to the extensions domain. *Explained in:* [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-never-import-from-a-target)

The plane of the code isn't shown by its folder, because a package can belong to several. It is recorded only in `architecture.config.json`.[^POS-55528]

[^POS-55528]: **POS-55528.** The plane of code must be recorded in `architecture.config.json`, and the folders don't show it. *Scope:* Every internal package, because one can belong to several planes.

## The framework has four layers: `foundation`, `core`, `authoring` and `tooling`

Each layer in this table imports only from itself and from those before it. The two inner layers define what every contract and every plan has, and the interfaces that a family or a target implements. The two outer ones have what the ways to write models share, among them the parser for the Prisma Schema Language, and the commands:[^POS-86588]

[^POS-86588]: **POS-86588.** The layers of the framework must be, from the innermost to the outermost: `foundation`, `core`, `authoring` and `tooling`. *Scope:* The framework.

| Layer | What it is responsible for |
| --- | --- |
| `foundation` | The types that every contract has, and the accompanying information of plans. A *contract* binds an application and its database: it lists what the database must have |
| `core` | The general interfaces for families, targets, adapters, drivers and extensions, the base from which each family's runtime is made, errors, and the form of the config |
| `authoring` | What the ways to write a contract share, among them the parser for the Prisma Schema Language[^POS-65754] |
| `tooling` | The commands, the code that writes a contract to its files, and the format of migrations on disk |

[^POS-79092]

[^POS-65754]: **POS-65754.** The parser for the Prisma Schema Language must be in the framework, and be shared by all families. *Scope:* Every contract in the Prisma Schema Language. How models become a contract is up to the family.
[^POS-79092]: **POS-79092.** In the framework, `foundation` must have the types of every contract, `core` the general interfaces, the base of the runtimes, errors and the form of the config, `authoring` what the ways to write a contract share, and `tooling` the commands, the writing of a contract to its files, and the format of migrations on disk. *Scope:* All code in `packages/1-framework`. `foundation` also has the accompanying information of plans and basic helpers, and `tooling` also the loader of the config, the language server, the telemetry and the plugin for Vite. *Explained in:* [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)

`foundation` belongs to the shared plane, and `authoring` and `tooling` to the control plane.[^POS-75564] `core` has separate parts for the control plane, for the execution plane, and for what both share.

[^POS-75564]: **POS-75564.** In the framework, `foundation` must belong to the shared plane, and `authoring` and `tooling` to the control plane. *Scope:* The framework. `core` has separate parts for the control plane, for the execution plane and for what both share. *Explained in:* [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)

The framework has no layer for running queries.[^POS-89743] Its part of this is an abstract base in `core`, and the runtime of each family extends it directly ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)).

[^POS-89743]: **POS-89743.** The framework must have no layer for running queries, but only an abstract base, which the runtime of each family extends directly. *Scope:* The runtime of every family. The base is in the layer `core`.

The commands contain no code for a family. The config supplies the family, and the commands call the functions that it offers[^POS-11368] ([ADR 150](../../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)). Only two lists in the framework name databases or their packages: the one from which `prisma orm init` offers a choice, and the one with the version of each package in a release.[^POS-19607] They have the names under which the packages are published, so the check of imports doesn't refuse them.

[^POS-11368]: **POS-11368.** The commands must contain no code for a family or a database, and call what the packages in the config bring. *Scope:* Every command. So their code imports nothing from a family, a target or the runtime. `orm init`, which runs before there is a config, calls the facade that the user has named. Only two lists name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Explained in:* [Command line: Command line](../command-line.md#command-line), [Command line: The commands contain no code for a particular database](../command-line.md#the-commands-contain-no-code-for-a-particular-database), [Writing a command](../command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)
[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Scope:* All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. The parser for the Prisma Schema Language is there, too, because all families share it (POS-65754). *Explained in:* [Glossary](../../glossary.md#framework-component), [Principles](../../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Writing a command](../command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Databases](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Extensions](../extensions.md#extensions), [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them)

## A family has layers for contracts, plans and running queries

The SQL family and the MongoDB family are divided in a similar way[^POS-23707], but a layer of one needn't have a counterpart in the other. A *plan* in this table is the description of a query from which it is run:[^POS-95105]

[^POS-23707]: **POS-23707.** The layers of the SQL family must be, from the innermost to the outermost: `core`, `authoring`, `tooling`, `lanes`, `runtime` and `family`. *Scope:* The SQL family. The framework and the MongoDB family have layers of their own. *Explained in:* [Packages and layering](../packages-and-layering.md#in-a-family-each-layer-imports-only-from-the-layers-before-it)
[^POS-95105]: **POS-95105.** A layer of one family needn't have a counterpart in another. *Scope:* Every family.

| What the code is responsible for | Layer in SQL | Layer in MongoDB |
| --- | --- | --- |
| What a contract for this family looks like | `core` | `foundation` |
| How models become such a contract | `authoring` | `authoring` |
| What `contract.d.ts`, the file with the types of a contract, contains for this family | `tooling` | `tooling` |
| The form of a plan | `lanes` | `query` |
| The ways to write a query | `lanes` | `query-builders` |
| The interfaces and commands by which a plan gets to the database | none | `transport` |
| How plans are run | `runtime` | `runtime` |
| The family's descriptor, for the commands[^POS-78168] | `family` | `family` |

[^POS-78725]

[^POS-78168]: **POS-78168.** In the SQL family, `core` must say what a contract and a schema look like, `authoring` turn models into a contract, `tooling` supply what `contract.d.ts` contains, `lanes` turn queries into plans, `runtime` run plans, and `family` have the descriptor for the commands. *Scope:* All code in `packages/2-sql-family`. The ORM client is an extension above the family. *Explained in:* [Packages and layering](../packages-and-layering.md#in-a-family-each-layer-imports-only-from-the-layers-before-it)
[^POS-78725]: **POS-78725.** In the MongoDB family, `foundation` must say what a contract looks like, `authoring` turn models into one, `tooling` supply what `contract.d.ts` contains, `query` have the form of a plan, `query-builders` the ways to write a query, `transport` the interfaces and commands to the database, `runtime` run plans, and `family` have the descriptor. *Scope:* All code in `packages/2-mongo-family`.

Each layer belongs to one plane, except `family`, which has a part for each of the three[^POS-81582]:

[^POS-81582]: **POS-81582.** In a family, `tooling` must belong to the control plane, and `runtime` to the execution plane. *Scope:* The SQL family and the MongoDB family. In the SQL family, `authoring` belongs to the control plane as well, and `lanes` to the execution plane. For `authoring` in the MongoDB family, see POS-39341. The layer `family` has a separate part for each of the three planes.

| Plane | Layers in SQL | Layers in MongoDB |
| --- | --- | --- |
| Shared plane | `core` | `foundation`, `authoring`, `query`, `transport` |
| Control plane | `authoring`, `tooling` | `tooling` |
| Execution plane | `lanes`, `runtime` | `query-builders`, `runtime`[^POS-76037][^POS-39341][^POS-81582] |

[^POS-76037]: **POS-76037.** The layer of a family that says what a contract looks like must belong to the shared plane. *Scope:* `core` in the SQL family, and `foundation` in the MongoDB family.
[^POS-39341]: **POS-39341.** In the MongoDB family, `query-builders` must belong to the execution plane, and `authoring`, `query` and `transport` to the shared plane. *Scope:* The MongoDB family.

The ORM client for SQL isn't in this table, because it is an extension above the family. The one for MongoDB is in `query-builders`.[^POS-58771]

[^POS-58771]: **POS-58771.** The ORM client for MongoDB must stand in the MongoDB family, in the layer `query-builders`. *Scope:* MongoDB. The ORM client for SQL databases is an extension above its family.

A family also holds what its adapters and drivers have in common, such as the interface by which an adapter for SQL is asked for a statement.[^POS-34415][^POS-42177] It never holds code for a single database.[^POS-37355] No package of a family imports one of a target.

[^POS-34415]: **POS-34415.** A family must bring its own way to describe storage in a contract, its own form of plans, a way to write queries, operations for migrations, and the interfaces for its adapters and drivers. *Scope:* Every family. *Explained in:* [Adding a family of databases: Adding a family of databases](../databases/adding-a-family.md#adding-a-family-of-databases), [Adding a family of databases: You write what depends on your data model or query language](../databases/adding-a-family.md#you-write-what-depends-on-your-data-model-or-query-language), [Adding a family of databases: Your family implements the interfaces that the framework defines](../databases/adding-a-family.md#your-family-implements-the-interfaces-that-the-framework-defines), [Adding a family of databases: Open questions: the order of the work, tests, queries and packages](../databases/adding-a-family.md#open-questions-the-order-of-the-work-tests-queries-and-packages)
[^POS-42177]: **POS-42177.** What several databases of a family have in common must be written once, in the shared code, and a target must add only what its own database has. *Scope:* Every family. For the SQL family, this is what follows from tables and SQL: how a contract describes tables, how a plan represents a statement, and the interfaces of adapters and drivers. *Explained in:* [Glossary](../../glossary.md#family), [Databases: The framework and families contain nothing particular to one database](../databases.md#the-framework-and-families-contain-nothing-particular-to-one-database), [Databases: The SQL databases share one family, and MongoDB has its own](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own)
[^POS-37355]: **POS-37355.** A family must hold no code for a single database, and none of its packages may import one of a target. *Scope:* Every family.

## All packages for one database are in one folder

The folder of a database has a package for each part of its support.[^POS-58499] Extensions for a single database are elsewhere.[^POS-90260] This is the one for PostgreSQL:

[^POS-58499]: **POS-58499.** The folders of a database must be numbered alike: `1-target` with the target descriptor, codecs, data types, and the planner and runner for migrations, `2-adapter` with the code that writes statements, `3-driver` with the connections, `4-codec-testkit` with help for testing codecs, and `9-facade` with the package that applications import. *Scope:* Every database in `packages/3-targets`. One that lacks a part leaves out its number. In the folder of MySQL, `1-mysql` and `2-mariadb` each have such a set, and `3-live-tests` has the tests that run on both.
[^POS-90260]: **POS-90260.** Extensions must stand in `packages/3-extensions`, even if they work with only one database. *Scope:* Every extension in this repository.

| Folder | What is in it | What it imports from this folder |
| --- | --- | --- |
| `1-target` | the target descriptor, codecs and data types, and the planner and runner for migrations | none[^POS-79642] |
| `2-adapter` | the code that writes SQL | the target descriptor |
| `3-driver` | connections, and the sending of statements | none[^POS-54921] |
| `4-codec-testkit` | help for testing codecs[^POS-58499] | what it needs of the ones above |
| `9-facade` | the package that applications import, which puts the others together | all three parts of the target[^POS-66298] |

[^POS-66298]: **POS-66298.** Of the packages for its database, a facade may import the target descriptor, the adapter and the driver. *Scope:* Every facade, in the folder `9-facade`. It may also import from the framework, from its family and from the code that several targets share, and the facade of a SQL database also the ORM client. MariaDB's may also import MySQL's packages.

The parts are packages of their own so that an application can replace one. Their order prevents circles between packages.[^POS-67725] If you work on one database, you find everything in one folder, and a further database adds one folder.[^POS-12566] A database without such a test kit, such as MongoDB, leaves out the number 4.[^POS-58499]

[^POS-67725]: **POS-67725.** The target descriptor, the adapter and the driver must be separate packages, so that an application can replace one of them. *Scope:* Every target. In npm, they are published together, with an entry point for each. *Explained in:* [What a published package contains](published-packages.md#with-your-own-adapter-you-assemble-the-client-yourself)
[^POS-12566]: **POS-12566.** A further database must add one folder under `packages/3-targets`. *Scope:* Every database whose support is in this repository. MariaDB, which is built on MySQL, stands in MySQL's folder.

MariaDB's packages build on MySQL's, so both are in one folder, MySQL as `1-mysql` and MariaDB as `2-mariadb`.[^POS-33433] In all other cases, the packages of one database don't import those of another.[^POS-22410]

[^POS-33433]: **POS-33433.** MariaDB's packages must stand in the folder of MySQL, because they are built on MySQL's. *Scope:* MariaDB. In all other cases, each database has a folder of its own.
[^POS-22410]: **POS-22410.** The packages of one database must not import those of another. *Scope:* Every database in `packages/3-targets`. The exceptions are MariaDB, whose packages import MySQL's, and the package with the tests that run on both.

Extensions are in `3-extensions`, even if they work with only one database, as the one for pgvector does.[^POS-90260] They use the same interfaces as an extension from somebody else, and a place of their own keeps this visible[^POS-99283] ([ADR 278](../../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md)).

[^POS-99283]: **POS-99283.** Prisma's own extensions must be built on the same published packages and interfaces as those of others. *Scope:* Every extension in this repository. The one for Supabase is built on PostgreSQL's facade, too (POS-93595). Prisma's own extensions may also rely on names below Generally Available that are on a list (POS-54583). *Explained in:* [Extensions: Extensions](../extensions.md#extensions), [Extensions: Anybody can write an extension, with the same published packages as Prisma](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma)

## `3-targets/0-shared` has code that targets of any family can use

This folder has code that several databases need and that depends on no database and no family. It belongs to the targets domain, because it serves the targets.[^POS-81864][^POS-91310] It isn't in the framework, which takes in what targets have in common only if each of them [implements it](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside), such as an interface. And it isn't in a family, because it isn't tied to one. That is what decides, and not which targets use it so far: a function that checks the text of a date for PostgreSQL and MySQL belongs here, although both are SQL databases. What only one family can use stays in that family. The largest part is one package with logic for values, `@internal/type-implementations`. PostgreSQL, SQLite, MySQL and MongoDB each have to find `Temporal`, JavaScript's interface for dates and times, and have to check decimal numbers. If each target had its own copy, the copies would drift apart as soon as one was corrected.

[^POS-81864]: **POS-81864.** The code that several targets share must belong to the targets domain. *Scope:* The code in `packages/3-targets/0-shared`.

The package with logic for values contains no SQL, no BSON, no codecs, no errors, and none of the descriptions by which a target registers its functions for default values.[^POS-75506] If something is wrong with a value, it returns this as data, and the target reports an error of its own.[^POS-71341] This costs each target a few lines, even where two of them report the same error ([ADR 314](../../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).

[^POS-75506]: **POS-75506.** The package with logic for values that several targets share must contain no SQL, no BSON, no codecs, no errors and no descriptors of generators. *Scope:* `type-implementations` in `packages/3-targets/0-shared`.
[^POS-71341]: **POS-71341.** If the logic for values that several targets share finds something wrong, it must return this as data, and the target must report the error. *Scope:* `type-implementations` in `packages/3-targets/0-shared`, even where two targets then report the same error.

## Each part of a target has `/control` and `/runtime` entry points

Commands import from `/control`, and the application from `/runtime`, so neither loads code that only the other needs. PostgreSQL's adapter is an example. Code in the package that both entry points use[^POS-35739] belongs to the shared plane, and imports nothing that belongs to only one of them.[^POS-59468][^POS-45441] The entry point `/control` of a target or an extension contains nothing of the runtime, which runs the application's queries.[^POS-39075] So the config of an application can import from `/control`, and emitting a contract loads no code of the runtime.

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Scope:* Target descriptors, adapters and drivers. *Explained in:* [Glossary](../../glossary.md#plane), [Writing a command](../command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Databases](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Packages and layering](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-59468]: **POS-59468.** No module may mix code for the control plane with code for the execution plane. *Scope:* Every package that belongs to both planes. What both need stands in a module of the shared plane. *Explained in:* [Packages and layering](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-45441]: **POS-45441.** The shared plane must import from neither the control plane nor the execution plane, and both may import from it. *Scope:* All code in the shared plane, such as the types of a contract and the code that validates one. *Explained in:* [Glossary](../../glossary.md#plane), [Packages and layering](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-39075]: **POS-39075.** The entry point `/control` of a target or an extension must contain nothing of the runtime, which runs the application's queries. *Scope:* Every target and extension, so that emitting a contract loads no code of the runtime. What commands need to read or change a database may be there.

Each of these parts has an entry of its own in `architecture.config.json`, the file with the domain, layer and plane of all code.[^POS-97040] It calls the control plane `migration`, and the execution plane `runtime`.[^POS-29810] The entries may not overlap.[^POS-35433] If a file had two, the rules of both would apply to it, and allowed imports would be reported as wrong.

[^POS-97040]: **POS-97040.** The domain, the layer and the plane of all code must be recorded in `architecture.config.json`. *Scope:* Every source file of an internal package. Examples, integration tests and scripts have no entries.
[^POS-29810]: **POS-29810.** The plane of code must say whether the code belongs to commands, to the running application, or to both. *Scope:* All code under `packages/`. The control plane has the code for commands, which emit a contract, and plan and run migrations. The execution plane builds and runs queries in the application. The shared plane has what both need. `architecture.config.json` calls the first two `migration` and `runtime`. *Explained in:* [Packages and layering](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-35433]: **POS-35433.** Each source file of an internal package must have exactly one entry in `architecture.config.json`. *Scope:* Every internal package. A package that belongs to several planes has an entry for each part, and the entries must not overlap.

The command `pnpm lint:deps` checks these entries in CI. It fails if a source file has none or more than one, so if you add a package, you have to decide where it belongs.[^POS-97040][^POS-35433] It compares the imports within each package with the rules. Between packages, it checks only that the framework names no target package, that no database depends on another, and the numbers of the folders of a database.[^POS-10994] Examples, integration tests and scripts have no entries, and the rules don't apply to them, because they use code from many layers.[^POS-22959]

[^POS-10994]: **POS-10994.** `pnpm lint:deps` must fail if an import within an internal package breaks the rules for domain, layer and plane, or if a source file has no entry or more than one in `architecture.config.json`. *Scope:* Every internal package, also in CI. Of the rules for imports between internal packages, the command checks only the numbers of the folders of a database, that no database depends on another, and that the framework names no target package. The others hold there without a check. The command has further checks, for example that only facades export names of other packages. *Explained in:* [Packages and layering](../packages-and-layering.md#packages-and-layering)
[^POS-22959]: **POS-22959.** The rules for imports by domain, layer and plane don't apply to examples, integration tests and scripts. *Scope:* Code that uses many layers and isn't part of an internal package. An example still imports only published packages, as an application does.

## Each language for models has a package that makes the contract

These packages are in the layer `authoring` of each family: `contract-psl` turns a Prisma schema into a contract, and `contract-ts` has the builder for contracts in TypeScript. The parser for the Prisma Schema Language, which both families use, is in the framework.[^POS-16846] The config names the *contract source*, the file with your models, and how it is read.[^TRM-795438] The commands get the contract through the config, and import neither of the two packages.[^POS-12379] So a further language needs no change to the commands. The code that interprets a schema reads no files itself, and returns what it finds wrong as data[^POS-21734] ([ADR 163](../../../architecture%20docs/adrs/ADR%20163%20-%20Provider-invoked%20source%20interpretation%20packages.md)).

[^POS-16846]: **POS-16846.** The code that turns one way of writing models into a contract must stand in a package of its own, in the layer `authoring` of the family. *Scope:* Every way to write a contract, such as the Prisma Schema Language and TypeScript. The parser for the Prisma Schema Language is shared by all families and stands in the framework.
[^TRM-795438]: **TRM-795438.** **Contract source** A contract source is the file or files in which a team writes its models, in the Prisma Schema Language or in TypeScript. *Explained in:* [Glossary](../../glossary.md#contract-source)
[^POS-12379]: **POS-12379.** The commands must ask the source that the config names for the contract, and import no package that turns models into one. *Scope:* Contracts in the Prisma Schema Language and in TypeScript, so that a further language needs no change to the commands.
[^POS-21734]: **POS-21734.** The code that interprets a Prisma schema must read no files itself, and return what it finds wrong as data. *Scope:* The packages that turn a Prisma schema into a contract. Reading the files is up to the contract provider in the config.

## An internal package for a family or database is named after it

You can tell from most names what a package is for. If it belongs to a family or a database, the name says which one. Otherwise, as in the framework and in `3-targets/0-shared`, it says only what the package contains:[^POS-35681][^POS-75068]

[^POS-35681]: **POS-35681.** The name of a package of a family should begin with the family. *Scope:* Every internal package of a family, such as `@internal/sql-builder`. The exceptions are `@internal/family-sql` and `@internal/family-mongo`.
[^POS-75068]: **POS-75068.** The name of a package for a database must have its part and the database. *Scope:* Every internal package in the folder of a database in `packages/3-targets`, such as `@internal/adapter-postgres`. A facade has only the database, as in `@internal/postgres`. The packages in `0-shared` belong to no database, and are named after their content. `target`, `adapter` and `driver` are written as full words.

- **All internal packages are called `@internal/…`,** apart from the tools of the repository itself, which are `@repo/…`.[^POS-83650]
- **A package of a family usually begins with the family,** as in `@internal/sql-builder` and `@internal/mongo-orm`.[^POS-35681]
- **A package for a database names its part and the database,** as in `@internal/adapter-postgres`.[^POS-75068] A facade has only the database, as in `@internal/postgres`.
- **A package that Prisma publishes as an extension is called `@internal/extension-<name>` inside the repository,** and not `ext-<name>`.[^POS-40639] `target`, `adapter` and `driver` are full words, too, and with a single form a search finds all of them ([ADR 153](../../../architecture%20docs/adrs/ADR%20153%20-%20Extension%20Package%20Naming%20Convention.md)).

[^POS-83650]: **POS-83650.** Internal packages must be called `@internal/…`, and the repository's own tools `@repo/…`. *Scope:* Every package that isn't published, except examples, apps and the test packages outside `packages/`, which have a plain name without a scope.
[^POS-40639]: **POS-40639.** The internal package of an extension that Prisma publishes must be called `@internal/extension-<name>`. *Scope:* Every such extension, also those that are published together, and not `@internal/ext-<name>`.

The layer generally doesn't appear in the name, because the folder shows it.[^POS-47398] If a name comes from nested folders, they are joined by hyphens.[^POS-17749]

[^POS-47398]: **POS-47398.** The name of an internal package should not contain its layer. *Scope:* Every internal package, because the folder shows the layer.
[^POS-17749]: **POS-17749.** If the name of an internal package comes from nested folders, they must be joined by hyphens. *Scope:* Every internal package.

Code imports a package by its name, and never by its folder.[^POS-86621] The folders are for people and for the check.

[^POS-86621]: **POS-86621.** Code must import another package by its name, and never by its folder. *Scope:* All code of Prisma ORM.
