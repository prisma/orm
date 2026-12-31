---
type: Subject Page
title: "What a published package contains"
description: "Which paths and names a published package of Prisma ORM offers, why only a facade passes on names of other packages, why each internal package is published in a single place, how an application replaces a part such as the adapter, how extensions for PostgreSQL's own modules are published, and how a published name is replaced. For example: a name that nothing outside its package uses isn't published. Which packages there are, and why an application lists them, is explained on Prisma ORM's npm packages."
x-presents: [POS-51697]
x-belongs-to: /design/subjects/packages-and-layering.md
---

# What a published package contains

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

Most published packages of Prisma ORM contain code of one or more *internal packages*.[^POS-79974] Each offers a part of its code under *entry points*, the paths from which others import, such as `@prisma/orm-postgres/runtime`. What it offers there is a promise: a path or a name that is Generally Available stays until the next major version.[^POS-43790]

[^POS-79974]: **POS-79974.** The code of an internal package must be published in only one package, and others must refer to it. *Scope:* Every internal package. *Explained in:* [Prisma ORM's npm packages](npm-packages.md#an-application-must-have-only-one-copy-of-prisma-orms-packages)
[^POS-43790]: **POS-43790.** A published path or name that is Generally Available must not be removed, or changed so that code that uses it breaks, before the next major version. *Scope:* Every published package that is Generally Available. Names may be added at any time. Names that begin with `ea_`, `preview_` or `rc_`, or for a type or a class with `Ea_`, `Preview_` or `Rc_`, may change, except those on the list in `packages/9-public/kept-level-names.json` and old names that are kept after a function or another API has moved up a level. The versioning policy lists the kinds of change that are still allowed, such as a security fix. *Explained in:* [Glossary](../../glossary.md#maturity-level)

So a package publishes a name only if there is a reason,[^POS-51697] as a rule each name has one place,[^POS-45406] and a name that is replaced goes on working beside the new one.[^POS-14672] Names can be added at any time.[^POS-43790]

[^POS-51697]: **POS-51697.** A package may publish a path or a name only for a reason, usually because something outside it uses it. *Scope:* Every published package that is Generally Available, because the name is then promised until the next major version. The reasons are a file that Prisma ORM has written, an application or the documentation for users, another published package or product of ours, and a type in the signature of a published name. An error message that tells users to call a name counts as documentation. Upgrade guides, release notes and the tests of example applications don't count. Also published are types with which users annotate their own code, unless they can write the same with other published types, all members of a set from which users choose if one member has a reason, and, with `ea_` in front, names that only an unfinished package of ours uses. Names that only stand together in a module are no such set, and neither are codec ids.
[^POS-45406]: **POS-45406.** Only a facade may export names of Prisma ORM's other packages. *Scope:* Every published package. An exception needs a reason: a file that Prisma ORM has written or another product of ours imports the name there, a target builds on another one, or a config that connects the parts itself imports the generic `defineConfig`. A page of the documentation website that uses the name there is a reason only until the page is changed. Documentation in this repository is no reason. Every facade and extension also exports `NonExhaustive` and `FutureCase` (POS-67135). A name of a library from somebody else isn't affected.
[^POS-14672]: **POS-14672.** If a published name is replaced, the old one must keep working beside the new one until the next major version, marked as deprecated. *Scope:* What is Generally Available.

The exception to the first sentence is a library integration, such as `@prisma/orm-better-auth`. It isn't put together from internal packages, but is written as a published package, and uses other published ones.[^POS-35368]

[^POS-35368]: **POS-35368.** A library integration must use, of Prisma ORM, only packages that Prisma publishes, and import none of the private packages in its repository. *Scope:* Every library integration, whoever writes it, also Prisma's own. One that is developed in Prisma ORM's repository may use the shared configuration for the build and for TypeScript there. *Explained in:* [Library integrations: Library integrations](../extensions/connecting-another-library.md#library-integrations), [Library integrations: An integration uses only published packages of Prisma ORM](../extensions/connecting-another-library.md#an-integration-uses-only-published-packages-of-prisma-orm)

[Prisma ORM's npm packages](npm-packages.md) explains which packages there are, and why your application lists some that it hardly ever imports. A *[facade](../../glossary.md#facade)* is the package that applications import for their database. *[Platform packages](../../glossary.md#platform-package)* contain the framework, the families and the targets, and facades and extensions are built on them.

## A package exports only what code outside it uses

A Generally Available package normally publishes a path or a name only if somebody outside it needs this, for one of these reasons[^POS-51697] ([ADR 345](../../../architecture%20docs/adrs/ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md)):

- **A file that Prisma ORM writes imports it,** such as `contract.d.ts` or a migration. This includes files that an earlier release has written, because users keep them.[^POS-54361]
- **An application or the documentation for users uses it.**[^POS-51697]
- **Another of our published packages imports it.** Somebody outside Prisma who builds a package of the same kind needs the same.[^POS-34723]
- **Another product of ours imports it,** such as the `prisma` command-line tool.[^POS-51697]
- **A type is in the signature of a published name.** Users can then write down the type that they pass or get.[^POS-60397]

[^POS-54361]: **POS-54361.** A path or name must stay published if a file that Prisma ORM has written imports it, also one from an earlier release. *Scope:* Packages that are Generally Available, for example the imports in `contract.d.ts` or a migration, because users keep these files.
[^POS-34723]: **POS-34723.** What one of our published packages imports from another must be published, so that others can build a package of the same kind. *Scope:* Every published package of Prisma ORM. A name that only an unfinished package uses can be published with `ea_` in front.
[^POS-60397]: **POS-60397.** A type that stands in the signature of a published name must be published, too. *Scope:* Every published name of a package that is Generally Available.

If a name has none of these reasons, don't publish it.[^POS-51697] Once it is Generally Available, it can't be removed before the next major version.[^POS-43790] A name that the package uses only for itself would then block later changes to the package.

Beyond these reasons, three kinds of names are published. A type with which users annotate their own code stays, unless they can write the same with other published types.[^POS-73489] If users choose from a set by what they need, such as the data types of PostgreSQL, the whole set is published as soon as one member has a reason.[^POS-95453] And a name that only an unfinished package of ours uses can be published with `ea_` in front, for [Early Access](../../../oss/versioning.md#a-function-can-be-below-its-packages-level), as in `ea_foo`.[^POS-34324] Such a name can still change, unless one of Prisma's own extensions [relies on it](#a-deprecated-name-keeps-working-until-the-next-major-version).[^POS-54583]

[^POS-73489]: **POS-73489.** A type with which users annotate their own code must stay published, unless they can write the same with other published types. *Scope:* Every published package that is Generally Available.
[^POS-95453]: **POS-95453.** If users choose from a set by what they need, the whole set must be published as soon as one member has a reason. *Scope:* Every such set, such as the data types of PostgreSQL. Names that only stand together in a module are no such set, and neither are codec ids.
[^POS-34324]: **POS-34324.** A name that only an unfinished package of ours uses may be published with `ea_` in front, for Early Access. *Scope:* Names in a package that is Generally Available, with `Ea_` for a type or a class. Such a name may still change, unless one of Prisma's own extensions relies on it.
[^POS-54583]: **POS-54583.** A name below Generally Available on which one of Prisma's own extensions or library integrations relies must be on a list, and stay there and keep working until the next major version, also if that extension or integration stops using it. *Scope:* Names in packages that are Generally Available. The list is `packages/9-public/kept-level-names.json`. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases)

No published path and no published name contains the word "internal".[^POS-21715] To a user, this would say "not for you", although what is Generally Available is promised to everybody.

[^POS-21715]: **POS-21715.** No published path and no published name may contain the word "internal". *Scope:* Every published package, because what is Generally Available is promised to everybody.

## As a rule, only a facade re-exports names from other packages

A facade exports under paths of its own what an application needs from the platform packages, because the application's code normally imports from the facade and from extensions only.[^POS-85051][^POS-49155] It takes over single entry points, and not whole packages, because each path is a promise.[^POS-81054]

[^POS-85051]: **POS-85051.** The facade of a database must connect the parts for this database, and offer everything that the code of an application needs from them. *Scope:* Every facade. An application imports from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, in code that does the work of an extension, if it replaces a part, such as the adapter, or in a test that calls the planner or the runner for migrations by hand. Two classes are missing in it so far (POS-441814). *Explained in:* [Prisma ORM's npm packages](npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)
[^POS-49155]: **POS-49155.** The code of an application may import from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as the adapter. *Scope:* Every application. A test that calls the planner or the runner for migrations by hand may import from them, too. Two classes for errors of queries, `SqlQueryError` and `SqlConnectionError`, have to be imported from there, because the facade lacks them (POS-441814). *Explained in:* [Glossary](../../glossary.md#platform-package), [Prisma ORM's npm packages](npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)
[^POS-81054]: **POS-81054.** A facade must take over single entry points of the platform packages, and never a whole package. *Scope:* Every facade, because each published path is a promise.

The facade also exports the types that occur in a contract.[^POS-97672] If an application builds declaration files, TypeScript writes the types of its contract into them, and has to name a module for each. It can only name one that the application may import ([ADR 242](../../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)). For the same reason, all facades and extensions export two small helper types of the framework, `NonExhaustive` and `FutureCase`.[^POS-67135]

[^POS-97672]: **POS-97672.** The entry point `contract-builder` of a facade must export every type to which the result of its `defineContract` refers. *Scope:* Every facade, also for types that a single contract doesn't use, such as those of all codecs of a SQL target. If an application builds declaration files, TypeScript can only name a type through a module that the contract file imports.
[^POS-67135]: **POS-67135.** Every facade and every extension must export the types `NonExhaustive` and `FutureCase` of the framework from each of its entry points. *Scope:* Prisma's own facades and extensions. An extension by somebody else must do so if it gives applications a value from one of Prisma ORM's open sets, such as an error code. Platform packages don't do it.

Any other package, also a target package, exports names of our other packages only as an exception, apart from these two types.[^POS-45406] If each package also exported what its users need besides, one name would be promised in several places, and nobody could see to which package it belongs. The exceptions and their reasons are in the file `packages/9-public/re-export-exceptions.json`, and a check in CI refuses others.[^POS-91508] One reason is that files which Prisma ORM has written import the name from there. Another is that a target builds on another one: MariaDB's exports the types of MySQL's operations, so that a package built on it needs only one target.

[^POS-91508]: **POS-91508.** Each exception to the rule that only facades export names of other packages must stand with its reason in `packages/9-public/re-export-exceptions.json`, and CI must refuse others. *Scope:* Every published package that isn't a facade. `NonExhaustive` and `FutureCase` in extensions need no entry, and neither do names of libraries from others.

A package may export a name from a library of somebody else if its own interface uses it, such as `BigNumber`.[^POS-51956]

[^POS-51956]: **POS-51956.** A package may export a name of a library from somebody else only if its own published interface uses it. *Scope:* Every published package, for example `BigNumber` in the framework.

## No code is published in two packages

Each piece of code is published in one package, and other packages refer to it. An application would otherwise get two copies, and [two copies of a platform package break it](npm-packages.md#an-application-must-have-only-one-copy-of-prisma-orms-packages). A second name isn't a second copy: `@prisma/orm-postgres/family-runtime` only passes on the module `@prisma/orm-family-sql/runtime`.[^POS-79974][^POS-42555]

[^POS-42555]: **POS-42555.** An application must have only one copy of each platform package. Two copies of the framework, for example, break it, because only the copy that has marked a value of a data type can read the mark. *Scope:* Every application, for the code that exchanges values with it. Prisma Composer loads a second copy on purpose, and hands none of its values to the application. *Explained in:* [Glossary: Target package](../../glossary.md#target-package), [Glossary: Platform package](../../glossary.md#platform-package), [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies), [Prisma ORM's npm packages: Prisma ORM's npm packages](npm-packages.md#prisma-orms-npm-packages), [Prisma ORM's npm packages: An application must have only one copy of Prisma ORM's packages](npm-packages.md#an-application-must-have-only-one-copy-of-prisma-orms-packages)

The platform packages follow the domains, with three exceptions.[^POS-45810] `@prisma/orm-family-sql` contains the internal packages of the SQL family, and `@prisma/orm-target-postgres` the target descriptor, the adapter and the driver. The exceptions are:

[^POS-45810]: **POS-45810.** The platform packages must follow the domains: one for each family, one for each database target, and two for the framework. *Scope:* Every platform package. The second package of the framework is its layer `tooling` (POS-58908). There are two more differences: the ORM client for SQL is published with the SQL family (POS-33629), and the code that several targets share with the framework (POS-76319).

- **The framework is published as two packages.** Its layer `tooling` is `@prisma/orm-toolchain`.[^POS-58908] The aim is that a deployed application doesn't load its dependencies, such as a code formatter and a language server.[^POS-46190]
- **The ORM client for SQL is in `@prisma/orm-family-sql`,**[^POS-33629] although it is among the extensions in the repository.
- **The code that several targets share is in `@prisma/orm-framework`,**[^POS-76319] such as the logic for dates and decimal numbers. The published package of every target depends on the framework, so there is one copy ([ADR 314](../../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).

[^POS-58908]: **POS-58908.** The framework must be published as two packages: its layer `tooling` as `@prisma/orm-toolchain`, and the rest as `@prisma/orm-framework`. *Scope:* The framework. `@prisma/orm-framework` also contains the code that several targets share. *Explained in:* [Prisma ORM's npm packages](npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)
[^POS-46190]: **POS-46190.** A deployed application is meant not to load `@prisma/orm-toolchain`. *Scope:* Every application, because the commands need large libraries, such as a code formatter. This isn't so yet: families and targets still depend on it. *Explained in:* [Prisma ORM's npm packages](npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)
[^POS-33629]: **POS-33629.** The ORM client for SQL databases must be published in `@prisma/orm-family-sql`. *Scope:* The ORM client for SQL databases, although it belongs to the extensions domain.
[^POS-76319]: **POS-76319.** The code that several targets share must be published in `@prisma/orm-framework`. *Scope:* The code in `packages/3-targets/0-shared`, such as the logic for dates and decimal numbers. The package of every target depends on the framework, so there is one copy. *Explained in:* [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside), [Prisma ORM's npm packages](npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)

The MariaDB target package contains only what MariaDB adds, and depends on that of MySQL.[^POS-48862]

[^POS-48862]: **POS-48862.** The target package of MariaDB must contain only what MariaDB adds, and depend on that of MySQL. *Scope:* `@prisma/orm-target-mariadb`.

## Generated files import nothing from packages that the application doesn't list

The files that Prisma ORM generates in your application, `contract.d.ts` and `migration.ts`, normally import only from the facade and the extensions. They may also import from another generated file by a relative path, or, in an application without a facade, from [modules of its own](#with-your-own-adapter-you-assemble-the-client-yourself). A package manager may refuse an import from a package that the application doesn't list.[^POS-37223] The commands take the names of these modules from the config, where the facade's `defineConfig` has put them. Prisma ORM can't know every facade, because others can publish one, too.[^POS-74674] If a name is missing, the command stops and writes nothing.[^POS-74237] An extension states itself from which of its modules its types are imported[^POS-79271] ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)).

[^POS-37223]: **POS-37223.** The files that Prisma ORM generates in an application must import only from packages that the application lists, by a name that is private to its own package, or by a relative path from another generated file. *Scope:* `contract.d.ts` and `migration.ts`, normally from the facade and the extensions. An application without a facade names modules of its own in the config. *Explained in:* [Adding a database](../databases/adding-a-database.md#applications-usually-import-prisma-orm-from-your-facade)
[^POS-74674]: **POS-74674.** The commands must take the names of the modules from which generated files import only from the config. *Scope:* Every command that writes `contract.d.ts` or `migration.ts`. The `defineConfig` of a facade puts the names there. For extensions, each states its own module. *Explained in:* [Adding a database](../databases/adding-a-database.md#applications-usually-import-prisma-orm-from-your-facade)
[^POS-74237]: **POS-74237.** If the config doesn't name the module that a command needs for a generated file, the command must stop and write nothing. *Scope:* Every command that writes `contract.d.ts`, also as a copy in the migrations folder, such as `db update`, or `migration.ts`. A command needs only the module for the files that it writes, and never works the name out.
[^POS-79271]: **POS-79271.** An extension, a target and an adapter must each state from which of its published modules its types are imported. *Scope:* Everything that adds types to `contract.d.ts`. A facade replaces the module of its target and adapter by its own, because the application imports from the facade.

## Bundlers can leave out what an application doesn't need

Importing a package normally has no side effects, and its modules have entry points of their own. The one exception is the entry point `/control` of a target, which sets the fallback for `Temporal`, JavaScript's interface for dates and times. The entry points that import it, such as `/config` of a facade, do so with it.[^POS-75120] So a bundler can leave out what neither the application nor the code that it imports needs. The code in all packages consists of ES modules, and none of it is CommonJS[^POS-36928] ([ADR 222](../../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)).

[^POS-75120]: **POS-75120.** Importing a published package must have no side effects. *Scope:* Every published package, so that a bundler can leave out what isn't needed. The one exception is the entry point `/control` of a target, which sets the fallback for `Temporal`, and with it every entry point that imports it, such as `/config` and `/control` of a facade. *Explained in:* [Principles](../../principles.md#your-application-carries-only-what-it-imports)
[^POS-36928]: **POS-36928.** Prisma ORM must be published only as ES modules, without entry points for CommonJS. *Scope:* Every published package, also of extensions. *Explained in:* [Principles: Prisma ORM must run wherever your JavaScript runs, and change with it](../../principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it), [Principles: Your application carries only what it imports](../../principles.md#your-application-carries-only-what-it-imports), [Purpose](../../purpose.md#who-it-is-for), [Supported platforms](../supported-platforms.md#a-project-has-to-use-es-modules)

The code avoids *barrel files*, which only gather exports of other files, for the same reason. They also hide what a package really uses.[^POS-84886] Where a package defines its entry points, such a file is allowed.

[^POS-84886]: **POS-84886.** Code should not have barrel files, which only gather exports of other files. *Scope:* All code of Prisma ORM. Where a package defines its entry points, such a file is allowed.

## A deprecated name keeps working until the next major version

If a name that is Generally Available is replaced, the new one is added beside it, and the old one is marked as deprecated and works until the next major version.[^POS-14672]

What isn't Generally Available is changed outright, without a layer that keeps the old form alive, and so is internal code.[^POS-32022] Only two kinds of names below Generally Available are kept until the next major version ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)):

[^POS-32022]: **POS-32022.** Internal code, and what is published but not Generally Available, must be changed outright, without a layer that keeps the old form alive. *Scope:* All code that isn't published, and every published API below Generally Available. Of the latter, only two kinds of names are kept until the next major version. The first is the old name of a function, a type or another API that moves up a level, unless a function then has other parameters or returns something else (POS-99804). The second is every name on the list in `packages/9-public/kept-level-names.json`, on which Prisma's own extensions or library integrations rely (POS-54583).

- **The old name of a function, a type or an option that moves up a level,** for example from `ea_search` to `preview_search`. If a function then has other parameters or returns something else, its old name is removed, unless it is on the list in the next point.[^POS-99804]
- **Names on which Prisma's own extensions or library integrations rely.** They are on a list, which has, for example, the names that the extension for Supabase uses. A name stays on it until the next major version, also if no extension uses it any more.[^POS-54583]

[^POS-99804]: **POS-99804.** If a function, a type or another API moves up a maturity level, its old name must keep working until the next major version, marked as deprecated. *Scope:* Every API below Generally Available whose name shows its level, such as `ea_search` or the type `Ea_Search`. If a function then has other parameters or returns something else, the old name is removed in the same release, unless it is on the list in `packages/9-public/kept-level-names.json`: a name on this list keeps working until the next major version in every case.

## All published packages are in the `@prisma` scope

All packages that Prisma publishes for Prisma ORM have names that begin with `@prisma/orm-`.[^POS-31891] There is no second scope for the platform packages, although it would separate them more visibly.[^POS-667692] It would accustom users to scopes that only look like Prisma's, and this is what somebody relies on who publishes a malicious package under a similar name.

[^POS-31891]: **POS-31891.** All published packages of Prisma ORM must be called `@prisma/orm-…`. *Scope:* Every package that Prisma publishes from this repository. The `prisma` tool comes from another one.
[^POS-667692]: **POS-667692.** The platform packages must be published under `@prisma`, and not under a second scope. *Scope:* Every platform package. A second scope would accustom users to scopes that only look like Prisma's, on which somebody relies who publishes a malicious package under a similar name.

| Name | Package |
| --- | --- |
| `@prisma/orm-<database>` | the facade of a database[^POS-38641] |
| `@prisma/orm-extension-<name>`, `@prisma/orm-postgres-contrib` | extensions[^POS-54275] |
| `@prisma/orm-<library>` | a library integration[^POS-38641] |
| `@prisma/orm-framework`, `@prisma/orm-toolchain` | the framework, and its commands and tools[^POS-58908] |
| `@prisma/orm-family-<family>` | a family[^POS-49683] |
| `@prisma/orm-target-<database>` | a database target[^POS-49683] |

[^POS-38641]: **POS-38641.** A facade must be named after its database alone, and a library integration after its library alone. *Scope:* Prisma's own packages, such as `@prisma/orm-postgres` and `@prisma/orm-better-auth`.
[^POS-54275]: **POS-54275.** An extension that Prisma publishes must be called `@prisma/orm-extension-<name>`. *Scope:* Prisma's own extensions, except those for contrib modules of PostgreSQL. The trusted ones are in `@prisma/orm-postgres-contrib` (POS-55262), and the others in a second package (POS-18159).
[^POS-49683]: **POS-49683.** A platform package must say in its name what it is: `@prisma/orm-family-<family>` or `@prisma/orm-target-<database>`. *Scope:* Platform packages for a family or a database. Those of the framework are `@prisma/orm-framework` and `@prisma/orm-toolchain`.

You get the commands from the `prisma` tool, and from none of these packages.[^POS-93628] `@prisma/orm-toolchain` has the ORM's commands as code, and `prisma`, which comes from another repository, runs them. So you have one command for all of Prisma's products.

[^POS-93628]: **POS-93628.** Prisma ORM must not publish a program of its own, but only the set of its commands. *Scope:* Every published package. `prisma` is developed in another repository, and runs the commands. *Explained in:* [Writing a command](../command-line/writing-a-command.md#the-commands-dont-depend-on-the-name-of-the-prisma-tool)

## Extensions for PostgreSQL's contrib modules share two packages

Where Prisma publishes an extension for an addition to PostgreSQL depends on who makes the addition, and on whether PostgreSQL marks it as trusted. PostgreSQL ships some additions itself, its *contrib modules*, such as `citext`, a text type that ignores upper and lower case ([ADR 313](../../../architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)):

- **PostgreSQL ships the module and marks it as *trusted*,** which means that whoever may create objects in a database can also install the module. The extensions for all of these are in `@prisma/orm-postgres-contrib`, with entry points for each, such as `/citext/control`.[^POS-55262] Their number is limited, because PostgreSQL decides on it. They aren't part of the facade, because every application on PostgreSQL would then have to download them.[^POS-61100]
- **PostgreSQL ships the module, but doesn't mark it as trusted.** These extensions are to share a second package, which is created with the first of them.[^POS-18159]
- **Somebody else makes the module,** as with pgvector. The extension has a package of its own, because the module has its own releases, and each host decides whether to offer it.[^POS-29873]

[^POS-55262]: **POS-55262.** Prisma ORM's extensions for contrib modules that PostgreSQL marks as trusted must be published in `@prisma/orm-postgres-contrib`, with entry points for each. *Scope:* Modules that PostgreSQL ships itself. *Explained in:* [Glossary](../../glossary.md#extension)
[^POS-61100]: **POS-61100.** Extensions for contrib modules must not be part of PostgreSQL's facade. *Scope:* Every contrib module, because every application on PostgreSQL would otherwise have to download the extension.
[^POS-18159]: **POS-18159.** Prisma ORM's extensions for contrib modules that PostgreSQL doesn't mark as trusted must be published together in a second package. *Scope:* Modules that PostgreSQL ships itself. The package is created with the first such extension.
[^POS-29873]: **POS-29873.** Prisma ORM's extension for a PostgreSQL module that somebody else makes must have a package of its own. *Scope:* For example the extensions for pgvector and PostGIS.

An extension stays where it was first published, also if PostgreSQL later marks its module differently. So you never have to change an import for this reason.[^POS-22519]

[^POS-22519]: **POS-22519.** Prisma ORM's extension for a PostgreSQL module must stay in the package where it was first published. *Scope:* Every extension for a module of PostgreSQL or of somebody else, also if PostgreSQL later marks the module differently, so that no import of a user changes.

## With your own adapter, you assemble the client yourself

If you want to use an *adapter* of your own, the part that writes the statement, your application does without the facade, and connects the target descriptor, the adapter and the driver of its database itself. You can replace another of these parts in the same way:[^POS-67725]

[^POS-67725]: **POS-67725.** The target descriptor, the adapter and the driver must be separate packages, so that an application can replace one of them. *Scope:* Every target. In npm, they are published together, with an entry point for each. *Explained in:* [Where the code of Prisma ORM is](where-the-code-stands.md#all-packages-for-one-database-are-in-one-folder)

```ts
import { createSqlExecutionStack } from '@prisma/orm-family-sql/runtime';
import postgresDriver from '@prisma/orm-target-postgres/driver/runtime';
import postgresTarget from '@prisma/orm-target-postgres/target/runtime';
import { myPooledAdapter } from './my-adapter';

const stack = createSqlExecutionStack({
  target: postgresTarget,
  adapter: myPooledAdapter,
  driver: postgresDriver,
});
```

Your application already lists these platform packages in its `package.json`. You remove the facade from there.[^POS-13140] `stack` is what the client is then created from. The facade also named the two modules from which generated files import, one for the types of the contract and one for migrations. Now you name both in your config.[^POS-83322] For the types, you write a small module that exports the types of the parts that you use, and give it a name such as `#contract-types` in the `imports` of your `package.json`. The config refuses a path instead of a name[^POS-78903] ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)). The facade can be left out because it contains no copy of the other parts.[^POS-92443] If they were compiled into it, nobody could exchange one ([ADR 242](../../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)).

[^POS-13140]: **POS-13140.** An application must list the facade and all packages that the facade needs in its own `package.json`. *Scope:* Every application with a facade, also for the library of its database. One that connects the parts itself lists the platform packages without a facade. `@prisma/cli-engine` isn't listed, because the `prisma` tool brings it in the version that it needs, and a line of the application's own would stay at the old one when `prisma` is updated. The exception is a Yarn project with `nmHoistingLimits: dependencies`. *Explained in:* [Glossary](../../glossary.md#facade), [Prisma ORM's npm packages: Prisma ORM's npm packages](npm-packages.md#prisma-orms-npm-packages), [Prisma ORM's npm packages: The application lists our packages, because they are peer dependencies](npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)
[^POS-83322]: **POS-83322.** An application without a facade must name the modules from which generated files import in its config: one for the types of the contract and one for migrations. *Scope:* Every application that connects the parts itself. For the types, it writes a small module that exports those of its parts.
[^POS-78903]: **POS-78903.** Prisma ORM must refuse a path, a URL or an empty text in place of a module's name in the config. *Scope:* The modules from which generated files import, because these files are written into several folders. A name that is private to the application's package, such as `#contract-types`, is accepted.
[^POS-92443]: **POS-92443.** A facade must contain no copy of the code of other packages, but only refer to it. *Scope:* Every facade, so that an application has one copy, and can replace a part. *Explained in:* [Prisma ORM's npm packages](npm-packages.md#an-application-must-have-only-one-copy-of-prisma-orms-packages)

The imports end in `/runtime`, so that the application doesn't load the code for the commands.[^POS-29796]

[^POS-29796]: **POS-29796.** An application that connects the parts itself has to import those that end in `/runtime`, so that it doesn't load the code for commands. *Scope:* Every application without a facade, in the code that runs queries.

## An application needn't list `@prisma/cli-engine`, because `prisma` brings it

The `prisma` tool brings the package `@prisma/cli-engine` itself, in exactly the version that it needs, so you normally don't list it.[^POS-13140] `@prisma/orm-toolchain` names it as a peer dependency, so Yarn reports it as missing if the application doesn't list it. This warning is harmless.[^POS-368708] A line of the application's own would stay at the old version when `prisma` is updated, and npm may then refuse to install. Only a Yarn project with the setting `nmHoistingLimits: dependencies` lists the package, because the toolchain couldn't find it otherwise ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

[^POS-368708]: **POS-368708.** A team should read a warning of its package manager about a peer dependency on one of Prisma ORM's packages, because it can mean that the versions don't fit together. *Scope:* Applications with pnpm, Yarn or Bun, which print a warning and go ahead, while npm refuses to install. The warning about `@prisma/cli-engine` is harmless. *Explained in:* [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [Prisma ORM's npm packages](npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)
