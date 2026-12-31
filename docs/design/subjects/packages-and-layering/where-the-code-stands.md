---
type: Subject Page
title: "Where the code of Prisma ORM stands"
description: "The folders of Prisma ORM's repository: what each layer of the framework, of SQL and of MongoDB is responsible for, how the packages of one database are ordered, where code goes that several targets share, how a package serves both planes, and how internal packages are named. For example: the facade of a database may import its target descriptor, its adapter and its driver. Why the code is divided like this is explained on Packages and layering."
x-presents: [POS-79642]
x-belongs-to: /design/subjects/packages-and-layering.md
---

# Where the code of Prisma ORM stands

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

Each internal package of Prisma ORM has a *domain*, a *layer* and a *plane*, which decide from where it may import.[^POS-63568] The layers of the framework and the families can be read from the folders. This page goes through the folders under `packages/`. [Packages and layering](../packages-and-layering.md) explains the three terms and the reasons for the rules.

[^POS-63568]: **POS-63568.** The domain of code must say which databases it is for: all, those of one family, or a single one. *Applies to:* All code under `packages/`. What is optional and built on top of the others is in the extensions domain, whatever it knows about databases. Code that several targets share is in the targets domain. *Why:* [Packages and layering](../packages-and-layering.md#packages-and-layering)

## The folders are numbered, and code imports from folders with a lower number

```text
packages/
  1-framework/      the framework
  2-sql-family/     the SQL family
  2-mongo-family/   the MongoDB family
  3-targets/        one folder for each database, and one for code that several targets share
  3-extensions/     the extensions
  9-public/         the published packages, and nothing else
```

[^POS-39265]

[^POS-39265]: **POS-39265.** `packages/9-public` must contain all published packages, and nothing else. *Applies to:* Every package. One outside of this folder can't be published.

The folders with the repository's own tools are left out here.

Code in a folder may import from a folder with a lower number, if the planes of the two allow it, and not from one with a higher number.[^POS-76249] Numbers are compared only between folders that stand in the same one. So `4-lanes` in the SQL family says nothing about `2-adapter` of PostgreSQL. The two families have the same number, because neither may import from the other.[^POS-46731] Extensions may import from targets although both have the number 3.[^POS-10044]

[^POS-76249]: **POS-76249.** The numbers of the folders must show the order: code imports from a folder with a lower number, and not from one with a higher number. *Applies to:* Folders that stand in the same folder, if the planes of the two allow it. Extensions may import from targets although both have the number 3. *Why:* [Packages and layering](../packages-and-layering.md#the-framework-and-each-family-have-layers-and-imports-lead-only-inwards)
[^POS-46731]: **POS-46731.** A family may import only from the framework, and never from another family, a target or an extension. *Applies to:* Every family, so that a change for the one can't break the other. *Why:* [Packages and layering: Packages and layering](../packages-and-layering.md#packages-and-layering), [Packages and layering: Code belongs to a domain: the framework, a family, the targets or the extensions](../packages-and-layering.md#code-belongs-to-a-domain-the-framework-a-family-the-targets-or-the-extensions)
[^POS-10044]: **POS-10044.** Targets may import only from the framework, the families and their own domain, and extensions from every domain. *Applies to:* Every target and every extension. Within the targets domain, a package may import the code that several targets share, and packages of its own database with a lower number. In Prisma's repository, only MariaDB's packages may import those of another database, MySQL. A target from somebody else may build on another target of its family. The facades of SQL databases also contain the ORM client, which belongs to the extensions domain. *Why:* [Packages and layering](../packages-and-layering.md#code-belongs-to-a-domain-the-framework-a-family-the-targets-or-the-extensions)

Planes don't show in this tree. A package can belong to several, so they are recorded only in `architecture.config.json`.[^POS-55528]

[^POS-55528]: **POS-55528.** The plane of code must be recorded in `architecture.config.json`, and the folders don't show it. *Applies to:* Every internal package, because one can belong to several planes.

## The framework has four layers, from the types of a contract out to the commands

A *contract* is the file that describes the data that an application needs. These are the layers, from the innermost to the outermost:[^POS-86588]

[^POS-86588]: **POS-86588.** The layers of the framework must be, from the innermost to the outermost: `foundation`, `core`, `authoring` and `tooling`. *Applies to:* The framework.

| Layer | What it is responsible for |
| --- | --- |
| `foundation` | The types that every contract has, and the accompanying information of plans |
| `core` | The general interfaces for families, targets, adapters, drivers and extensions, the base from which each family's runtime is made, errors, and the form of the config |
| `authoring` | What the ways to write a contract share, among them the parser for the Prisma Schema Language[^POS-65754] |
| `tooling` | The commands, the code that writes a contract to its files, and the format of migrations on disk |

[^POS-79092]

[^POS-65754]: **POS-65754.** The parser for the Prisma Schema Language must be in the framework, and be shared by all families. *Applies to:* Every contract in the Prisma Schema Language. How models become a contract is up to the family.
[^POS-79092]: **POS-79092.** In the framework, `foundation` must have the types of every contract, `core` the general interfaces, the base of the runtimes, errors and the form of the config, `authoring` what the ways to write a contract share, and `tooling` the commands, the writing of a contract to its files, and the format of migrations on disk. *Applies to:* All code in `packages/1-framework`. `foundation` also has the accompanying information of plans and basic helpers, and `tooling` also the loader of the config, the language server, the telemetry and the plugin for Vite.

`foundation` belongs to the shared plane, and `authoring` and `tooling` to the control plane.[^POS-75564] `core` has separate parts for the control plane, for the execution plane, and for what both share.

[^POS-75564]: **POS-75564.** In the framework, `foundation` must belong to the shared plane, and `authoring` and `tooling` to the control plane. *Applies to:* The framework. `core` has separate parts for the control plane, for the execution plane and for what both share.

The framework has no layer for running queries.[^POS-89743] Its part of this is an abstract base in `core`, and the runtime of each family extends it directly ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)).

[^POS-89743]: **POS-89743.** The framework must have no layer for running queries, but only an abstract base, which the runtime of each family extends directly. *Applies to:* The runtime of every family. The base is in the layer `core`.

The commands know no family. The config supplies one, and the commands call the functions that it offers[^POS-11368] ([ADR 150](../../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)).

[^POS-11368]: **POS-11368.** The commands must contain no code for a family or a database, and call what the packages in the config bring. *Applies to:* Every command. So their code imports nothing from a family, a target or the runtime. `orm init`, which runs before there is a config, calls the facade that the user has named. Only two lists name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Why:* [Command line](../command-line.md#the-config-names-the-contract-source-the-database-and-the-extensions), [Writing a command](../command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config)

## A family has layers for contracts, for plans and for running queries

A query is first written as a *plan*, which is then run. The two families are divided in a similar way, but a layer of one needn't have a counterpart in the other:[^POS-95105]

[^POS-95105]: **POS-95105.** A layer of one family needn't have a counterpart in another. *Applies to:* Every family.

| What the code is responsible for | Layer in SQL | Layer in MongoDB |
| --- | --- | --- |
| What a contract for this family looks like | `core` | `foundation` |
| How models become such a contract | `authoring` | `authoring` |
| What `contract.d.ts`, the file with the types of a contract, contains for this family | `tooling` | `tooling` |
| The form of a plan | `lanes` | `query` |
| The ways to write a query | `lanes` | `query-builders` |
| The interfaces and commands by which a plan gets to the database | none | `transport` |
| How plans are run | `runtime` | `runtime` |
| The family's descriptor, for the commands | `family` | `family` |

[^POS-78725]

[^POS-78725]: **POS-78725.** In the MongoDB family, `foundation` must say what a contract looks like, `authoring` turn models into one, `tooling` supply what `contract.d.ts` contains, `query` have the form of a plan, `query-builders` the ways to write a query, `transport` the interfaces and commands to the database, `runtime` run plans, and `family` have the descriptor. *Applies to:* All code in `packages/2-mongo-family`.

In both families, `tooling` belongs to the control plane, and `runtime` to the execution plane. In the SQL family, `authoring` belongs to the control plane, too.[^POS-81582] The layer for contracts, `core` or `foundation`, belongs to the shared plane.[^POS-76037] In the MongoDB family, `query-builders` belongs to the execution plane, and `transport` to the shared plane.[^POS-39341]

[^POS-81582]: **POS-81582.** In a family, `tooling` must belong to the control plane, and `runtime` to the execution plane. *Applies to:* The SQL family and the MongoDB family. In the SQL family, `authoring` belongs to the control plane as well.
[^POS-76037]: **POS-76037.** The layer of a family that says what a contract looks like must belong to the shared plane. *Applies to:* `core` in the SQL family, and `foundation` in the MongoDB family.
[^POS-39341]: **POS-39341.** In the MongoDB family, `query-builders` must belong to the execution plane, and `transport` to the shared plane. *Applies to:* The MongoDB family.

The ORM client for SQL isn't in this table, because it is an extension above the family. The one for MongoDB stands in `query-builders`.[^POS-58771]

[^POS-58771]: **POS-58771.** The ORM client for MongoDB must stand in the MongoDB family, in the layer `query-builders`. *Applies to:* MongoDB. The ORM client for SQL databases is an extension above its family.

A family also holds what its adapters and drivers have in common, such as the interface by which an adapter for SQL is asked for a statement.[^POS-34415][^POS-42177] It never holds code for a single database.[^POS-37355] No package of a family imports one of a target.

[^POS-34415]: **POS-34415.** A family must bring its own way to describe storage in a contract, its own form of plans, a way to write queries, operations for migrations, and the interfaces for its adapters and drivers. *Applies to:* Every family. *Why:* [Databases](../databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family)
[^POS-42177]: **POS-42177.** What several databases of a family have in common must be written once, in the shared code, and a target must add only what its own database has. *Applies to:* Every family. For the SQL family, this is what follows from tables and SQL: how a contract describes tables, how a plan represents a statement, and the interfaces of adapters and drivers. *Why:* [Databases: The SQL databases share one family, and MongoDB has its own](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Databases: The framework and the families never check which database they work with](../databases.md#the-framework-and-the-families-never-check-which-database-they-work-with)
[^POS-37355]: **POS-37355.** A family must hold no code for a single database, and none of its packages may import one of a target. *Applies to:* Every family.

## All packages for one database are in one folder

This is the folder for PostgreSQL:

| Folder | What is in it | What it imports from this folder |
| --- | --- | --- |
| `1-target` | the target descriptor, codecs and data types, and the planner and runner for migrations | none[^POS-79642] |
| `2-adapter` | the code that writes SQL | the target descriptor |
| `3-driver` | connections, and the sending of statements | none[^POS-54921] |
| `4-codec-testkit` | help for testing codecs | what it needs of the ones above |
| `9-facade` | the package that applications import, which puts the others together | all three parts of the target[^POS-66298] |

[^POS-79642]: **POS-79642.** All packages for one database must stand in one folder, and import only those of this folder that have a lower number. *Applies to:* Every database in `packages/3-targets`, for the packages of its own database. A driver imports none of the others, although its number is higher. MariaDB's packages stand in the folder of MySQL and import MySQL's. Extensions for a single database stand elsewhere. *Why:* [Packages and layering](../packages-and-layering.md#the-framework-and-each-family-have-layers-and-imports-lead-only-inwards)
[^POS-54921]: **POS-54921.** A driver must not import the target descriptor or the adapter, and the adapter may import the target descriptor. *Applies to:* Every database in `packages/3-targets`. *Why:* [Packages and layering](../packages-and-layering.md#the-framework-and-each-family-have-layers-and-imports-lead-only-inwards)
[^POS-66298]: **POS-66298.** Of the packages for its database, a facade may import the target descriptor, the adapter and the driver. *Applies to:* Every facade, in the folder `9-facade`. It may also import from the framework, from its family and from the code that several targets share, and the facade of a SQL database also the ORM client. MariaDB's may also import MySQL's packages.

Each is a package of its own, so an application can replace one.[^POS-67725] The order prevents circles between packages. Whoever works on one database finds everything in one folder, and a further database adds one folder.[^POS-12566] A database without such a test kit, such as MongoDB, leaves out the number 4.[^POS-58499]

[^POS-67725]: **POS-67725.** The target descriptor, the adapter and the driver must be separate packages, so that an application can replace one of them. *Applies to:* Every target. In npm, they are published together, with an entry point for each. *Why:* [Packages and layering](../packages-and-layering.md#the-framework-and-each-family-have-layers-and-imports-lead-only-inwards), [What a published package contains](published-packages.md#an-application-with-its-own-adapter-imports-platform-packages-instead-of-the-facade)
[^POS-12566]: **POS-12566.** A further database must add one folder under `packages/3-targets`. *Applies to:* Every database whose support is in this repository. MariaDB, which is built on MySQL, stands in MySQL's folder.
[^POS-58499]: **POS-58499.** The folders of a database must be numbered alike: `1-target` with the target descriptor, codecs, data types, and the planner and runner for migrations, `2-adapter` with the code that writes statements, `3-driver` with the connections, `4-codec-testkit` with help for testing codecs, and `9-facade` with the package that applications import. *Applies to:* Every database in `packages/3-targets`. One that lacks a part leaves out its number. In the folder of MySQL, `1-mysql` and `2-mariadb` each have such a set, and `3-live-tests` has the tests that run on both.

MariaDB's packages build on MySQL's, so both stand in one folder, MySQL as `1-mysql` and MariaDB as `2-mariadb`. In all other cases, the packages of one database don't import those of another.[^POS-22410]

[^POS-22410]: **POS-22410.** The packages of one database must not import those of another. *Applies to:* Every database in `packages/3-targets`. The exceptions are MariaDB, whose packages import MySQL's, and the package with the tests that run on both.

Extensions stand in `3-extensions`, even if they work with only one database, as the one for pgvector does.[^POS-90260] They use the same interfaces as an extension from somebody else, and a place of their own keeps this visible[^POS-99283] ([ADR 278](../../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md)).

[^POS-90260]: **POS-90260.** Extensions must stand in `packages/3-extensions`, even if they work with only one database. *Applies to:* Every extension in this repository.
[^POS-99283]: **POS-99283.** Prisma's own extensions must use the same interfaces as an extension from somebody else. *Applies to:* Every extension in this repository. The one for Supabase also uses names below Generally Available that are kept for Prisma's own extensions.

## `3-targets/0-shared` has the code that targets of both families share

The code in this folder belongs to the targets domain, because it serves the targets.[^POS-81864] It depends on no database and no family.[^POS-91310] It isn't in the framework, because no target fills it in as it does an interface, and not in a family, because targets of both families use it. The largest part is one package with logic for values. PostgreSQL, SQLite, MySQL and MongoDB each have to find `Temporal`, JavaScript's interface for dates and times, and have to check decimal numbers. If each target had its own copy, the copies would drift apart as soon as one was corrected.

[^POS-81864]: **POS-81864.** The code that several targets share must belong to the targets domain. *Applies to:* The code in `packages/3-targets/0-shared`.
[^POS-91310]: **POS-91310.** Code that several targets need, but none fills in, must stand beside the targets, in a package that depends on no database and no family. *Applies to:* Also code that only targets of one family use so far, if it isn't tied to this family. For example the check whether a text is a decimal number. Code that only one family can use stays in that family. The folder is `packages/3-targets/0-shared`. *Why:* [Packages and layering](../packages-and-layering.md#shared-code-belongs-in-an-inner-layer-or-beside-the-targets-that-need-it)

This package contains no SQL, no BSON, no codecs, no errors and no descriptors of generators.[^POS-75506] If something is wrong with a value, it returns this as data, and the target reports an error of its own.[^POS-71341] This costs each target a few lines, even where two of them report the same error ([ADR 314](../../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).

[^POS-75506]: **POS-75506.** The package with logic for values that several targets share must contain no SQL, no BSON, no codecs, no errors and no descriptors of generators. *Applies to:* `type-implementations` in `packages/3-targets/0-shared`.
[^POS-71341]: **POS-71341.** If the logic for values that several targets share finds something wrong, it must return this as data, and the target must report the error. *Applies to:* `type-implementations` in `packages/3-targets/0-shared`, even where two targets then report the same error.

## A package for both planes has the entry points `/control` and `/runtime`

PostgreSQL's adapter, for example, has `/control` for commands and `/runtime` for the application.[^POS-35739] Code in the package that both entry points use belongs to the shared plane, and imports nothing that belongs to only one of them.[^POS-59468][^POS-45441] The entry point `/control` of a target or an extension contains nothing of the runtime, which runs the application's queries.[^POS-39075] So the config of an application can import them, and emitting a contract loads no code of the runtime.

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Applies to:* Target descriptors, adapters and drivers. *Why:* [Writing a command](../command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config), [Target descriptor, adapter and driver in detail](../databases/parts.md#descriptors-can-be-imported-without-connecting-to-a-database), [Packages and layering](../packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other)
[^POS-59468]: **POS-59468.** No module may mix code for the control plane with code for the execution plane. *Applies to:* Every package that belongs to both planes. What both need stands in a module of the shared plane. *Why:* [Packages and layering](../packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other)
[^POS-45441]: **POS-45441.** The shared plane must import from neither the control plane nor the execution plane, and both may import from it. *Applies to:* All code in the shared plane, such as the types of a contract and the code that validates one. *Why:* [Packages and layering](../packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other)
[^POS-39075]: **POS-39075.** The entry point `/control` of a target or an extension must contain nothing of the runtime, which runs the application's queries. *Applies to:* Every target and extension, so that emitting a contract loads no code of the runtime. What commands need to read or change a database may be there.

In `architecture.config.json`, each of these parts has an entry of its own. The entries may not overlap.[^POS-35433] If a file had two, the rules of both would apply to it, and allowed imports would be reported as wrong.

[^POS-35433]: **POS-35433.** Each source file of an internal package must have exactly one entry in `architecture.config.json`. *Applies to:* Every internal package. A package that belongs to several planes has an entry for each part, and the entries must not overlap. *Why:* [Packages and layering](../packages-and-layering.md#in-ci-pnpm-lintdeps-checks-imports-against-domain-layer-and-plane)

## The Prisma Schema Language and TypeScript each have a package that turns models into a contract

The code that turns a Prisma schema into a contract for SQL stands in one package, and the builder for contracts in TypeScript in another.[^POS-16846] The config names the source of the contract. The commands ask this source for the contract, and import neither of the two packages.[^POS-12379] So a further language needs no change to the commands. The code that interprets a schema reads no files itself, and returns what it finds wrong as data[^POS-21734] ([ADR 163](../../../architecture%20docs/adrs/ADR%20163%20-%20Provider-invoked%20source%20interpretation%20packages.md)).

[^POS-16846]: **POS-16846.** The code that turns one way of writing models into a contract must stand in a package of its own, in the layer `authoring` of the family. *Applies to:* Every way to write a contract, such as the Prisma Schema Language and TypeScript. The parser for the Prisma Schema Language is shared by all families and stands in the framework.
[^POS-12379]: **POS-12379.** The commands must ask the source that the config names for the contract, and import no package that turns models into one. *Applies to:* Contracts in the Prisma Schema Language and in TypeScript, so that a further language needs no change to the commands.
[^POS-21734]: **POS-21734.** The code that interprets a Prisma schema must read no files itself, and return what it finds wrong as data. *Applies to:* The packages that turn a Prisma schema into a contract. Reading the files is up to the contract provider in the config.

## An internal package for a family or database is named after it

Code imports a package by its name, and never by its folder.[^POS-86621] The folders are for people and for the check. If a name comes from nested folders, they are joined by hyphens.[^POS-17749]

[^POS-86621]: **POS-86621.** Code must import another package by its name, and never by its folder. *Applies to:* All code of Prisma ORM.
[^POS-17749]: **POS-17749.** If the name of an internal package comes from nested folders, they must be joined by hyphens. *Applies to:* Every internal package.

- **All internal packages are called `@internal/…`,** apart from the tools of the repository itself, which are `@repo/…`.[^POS-83650]
- **A package of a family usually begins with the family,** as in `@internal/sql-builder` and `@internal/mongo-orm`.[^POS-35681]
- **A package for a database names its part and the database,** as in `@internal/adapter-postgres`.[^POS-75068] A facade has only the database, as in `@internal/postgres`.
- **A package that Prisma publishes as an extension is called `@internal/extension-<name>` inside the repository,** and not `ext-<name>`.[^POS-40639] `target`, `adapter` and `driver` are full words, too, and with a single form a search finds all of them ([ADR 153](../../../architecture%20docs/adrs/ADR%20153%20-%20Extension%20Package%20Naming%20Convention.md)).

[^POS-83650]: **POS-83650.** Internal packages must be called `@internal/…`, and the repository's own tools `@repo/…`. *Applies to:* Every package that isn't published, except examples, apps and the test packages outside `packages/`, which have a plain name without a scope.
[^POS-35681]: **POS-35681.** The name of a package of a family should begin with the family. *Applies to:* Every internal package of a family, such as `@internal/sql-builder`. The exceptions are `@internal/family-sql` and `@internal/family-mongo`.
[^POS-75068]: **POS-75068.** The name of a package for a database must have its part and the database. *Applies to:* Every internal package in the folder of a database in `packages/3-targets`, such as `@internal/adapter-postgres`. A facade has only the database, as in `@internal/postgres`. The packages in `0-shared` belong to no database, and are named after their content.
[^POS-40639]: **POS-40639.** The internal package of an extension that Prisma publishes must be called `@internal/extension-<name>`. *Applies to:* Every such extension, also those that are published together.

The layer generally doesn't appear in the name, because the folder shows it.[^POS-47398]

[^POS-47398]: **POS-47398.** The name of an internal package should not contain its layer. *Applies to:* Every internal package, because the folder shows the layer.
