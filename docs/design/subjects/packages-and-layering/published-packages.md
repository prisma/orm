---
type: Subject Page
title: "What a published package contains"
description: "Which paths and names a published package of Prisma ORM offers, why only a facade passes on names of other packages, why each internal package is published in a single place, how an application replaces a part such as the adapter, how extensions for PostgreSQL's own modules are published, and how a published name is replaced. For example: a name that nothing outside its package uses isn't published. Which packages there are, and for whom, is explained on Packages and layering."
x-presents: [POS-51697]
x-belongs-to: /design/subjects/packages-and-layering.md
---

# What a published package contains

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

Most published packages of Prisma ORM, such as `@prisma/orm-postgres`, are put together from *internal packages*, into which the code is divided. Only a library integration, such as `@prisma/orm-better-auth`, is written as a published package, and uses other published ones.[^POS-22411] This page says what the packages offer under their *entry points*, the paths from which others import, such as `@prisma/orm-postgres/runtime`.

The kinds of packages are explained on [Packages and layering](../packages-and-layering.md#prisma-publishes-some-packages-for-applications-and-others-for-authors-of-extensions). A *[facade](../../glossary.md#facade)* is the package that applications import for their database. *[Platform packages](../../glossary.md#platform-package)* contain the framework, the families and the targets, and facades and extensions are built on them.

## A published name needs a reason, such as use by applications

What is Generally Available in a package is promised until the next major version. Until then, names can be added, but this one can't be removed.[^POS-43790] If a package published a name that it uses only for itself, this name would block later changes to the package. So a Generally Available package publishes a path or a name for one of these reasons[^POS-51697] ([ADR 345](../../../architecture%20docs/adrs/ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md)):

- **A file that Prisma ORM writes imports it,** such as `contract.d.ts` or a migration. This includes files that an earlier release has written, because users keep them.[^POS-54361]
- **An application or the documentation for users uses it.**
- **Another of our published packages imports it.** Somebody outside Prisma who builds a package of the same kind needs the same.[^POS-34723]
- **Another product of ours imports it,** such as the `prisma` command-line tool.
- **A type stands in the signature of a published name.** Users can then write down the type that they pass or get.[^POS-60397]

Three kinds of names are published beyond this. A type with which users annotate their own code stays, unless they can write the same with other published types.[^POS-73489] If users choose from a set by what they need, such as the data types of PostgreSQL, the whole set is published as soon as one member has a reason.[^POS-95453] And a name that only an unfinished package of ours uses can be published with `ea_` in front, for [Early Access](../../../oss/versioning.md#a-function-can-be-below-its-packages-level), as in `ea_foo`.[^POS-34324] Such a name can still change, unless one of Prisma's own extensions [relies on it](#a-deprecated-name-keeps-working-until-the-next-major-version).

No published path and no published name contains the word "internal".[^POS-21715] To a user, this would say "not for you", although what is Generally Available is promised to everybody.

## As a rule, only a facade re-exports names from other packages

An application imports Prisma ORM from the facade. So the facade exports, under paths of its own, what the application needs from the platform packages.[^POS-85051] It takes over single entry points, and not whole packages, because each path is a promise.[^POS-81054]

The facade also exports the types that occur in a contract.[^POS-97672] If an application builds declaration files, TypeScript writes the types of its contract into them, and has to name a module for each. It can only name one that the application may import ([ADR 242](../../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)). For the same reason, all facades and extensions export two small helper types of the framework, `NonExhaustive` and `FutureCase`.[^POS-67135]

Apart from these two types, a package that isn't a facade exports names of our other packages only as an exception.[^POS-45406] If each package also exported what its users need besides, one name would be promised in several places, and nobody could see to which package it belongs. The exceptions stand with their reasons in the file `packages/9-public/re-export-exceptions.json`, and a check in CI refuses others.[^POS-91508] One reason is that files which Prisma ORM has written import the name from there. Another is that a target builds on another one: MariaDB's exports the types of MySQL's operations, so that a package built on it needs only one target.

This is about names of Prisma ORM's own packages. A package may export a name from another library if its own interface uses it, such as `BigNumber`.[^POS-51956]

## No code is published in two packages

The framework marks each value of a data type when it creates it, and only the same copy of the framework can read this mark. If two published packages contained the same internal package, an application would have two copies, and one could refuse the values of the other. So the code is published in one place, and others refer to it.[^POS-79974][^POS-42555] `@prisma/orm-postgres/family-runtime` and `@prisma/orm-family-sql/runtime` are two names for the same module.

In general, the platform packages follow the domains:[^POS-45810] `@prisma/orm-family-sql` contains the internal packages of the SQL family, and `@prisma/orm-target-postgres` the target descriptor, the adapter and the driver. There are three differences:

- **The framework is published as two packages.** Its layer `tooling` is `@prisma/orm-toolchain`.[^POS-58908] The aim is that a deployed application doesn't load its dependencies, such as a code formatter and a language server.[^POS-46190]
- **The ORM client for SQL is in `@prisma/orm-family-sql`,**[^POS-33629] although it stands among the extensions in the repository.
- **The code that several targets share is in `@prisma/orm-framework`,**[^POS-76319] such as the logic for dates and decimal numbers. The published package of every target depends on the framework, so there is one copy ([ADR 314](../../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).

The MariaDB target package contains only what MariaDB adds, and depends on that of MySQL.[^POS-48862]

## Bundlers can tree-shake Prisma ORM's packages

Importing a package has no side effects, and its modules have entry points of their own.[^POS-75120] So a bundler can leave out what neither the application nor the code that it imports needs. The code in all packages consists of ES modules, and none of it is CommonJS[^POS-36928] ([ADR 222](../../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)).

For the same reason, the code avoids *barrel files*, which only gather exports of other files.[^POS-84886] They also hide what a package really uses. Where a package defines its entry points, such a file is allowed.

## Generated files import only from packages that the application lists

`contract.d.ts` and `migration.ts` import types and functions. A package manager may refuse an import from a package that the application doesn't list, so these files use the facade and the extensions.[^POS-37223] Prisma ORM can't know every facade, because others can publish one, too. Therefore the facade's `defineConfig` puts the names of its modules into the config, and the commands take them from there.[^POS-74674] If a name is missing, the command stops and writes nothing.[^POS-74237] An extension states itself from which of its modules its types are imported[^POS-79271] ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)).

## An application with its own adapter imports platform packages instead of the facade

A facade contains little code of its own: it connects the target descriptor, the adapter and the driver of a database. An application can do this itself, and use another part in place of one of them:[^POS-67725]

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

The application already lists these platform packages in its `package.json`, and removes the facade from there. The facade also named the two modules from which generated files import, one for the types of the contract and one for migrations. The application now names both in its config.[^POS-83322] For the types, it writes a small module that exports those of its parts, and gives it a name such as `#contract-types` in the `imports` of its `package.json`. In the config, a path instead of a name is refused[^POS-78903] ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)). An application can do without the facade because no facade contains a copy of the other parts.[^POS-92443] If they were compiled into it, nobody could exchange one ([ADR 242](../../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)).

The imports end in `/runtime`, so that the application doesn't load the code for commands.[^POS-29796]

## Extensions for PostgreSQL's contrib modules share two packages, and pgvector has its own

PostgreSQL calls additions to the database server *extensions*, too. Those that it ships itself are its *contrib modules*, such as `citext`, a text type that ignores upper and lower case. Prisma ORM has an extension for several of them. Where such an extension is published depends on the module ([ADR 313](../../../architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)):

- **PostgreSQL ships the module and marks it as *trusted*,** which means that whoever may create objects in a database can also install the module. The extensions for all of these are in `@prisma/orm-postgres-contrib`, with entry points for each, such as `/citext/control`.[^POS-55262] Their number is limited, because PostgreSQL decides on it. They aren't part of the facade, because every application on PostgreSQL would then have to download them.[^POS-61100]
- **PostgreSQL ships the module, but doesn't mark it as trusted.** These extensions belong together in a second package.[^POS-18159]
- **Somebody else makes the module,** as with pgvector. The extension has a package of its own, because the module has its own releases, and each host decides whether to offer it.[^POS-29873]

If PostgreSQL later marks a module differently, its extension stays where it was first published.[^POS-22519] So no import of a user changes.

## All published packages are in the `@prisma` scope

[^POS-31891]

A second scope for the platform packages would separate them more visibly. But it would accustom users to scopes that only look like Prisma's, and this is what somebody relies on who publishes a malicious package under a similar name.

| Name | Package |
| --- | --- |
| `@prisma/orm-<database>` | the facade of a database[^POS-38641] |
| `@prisma/orm-extension-<name>`, `@prisma/orm-postgres-contrib` | extensions[^POS-54275] |
| `@prisma/orm-<library>` | a library integration |
| `@prisma/orm-framework`, `@prisma/orm-toolchain` | the framework, and its commands and tools |
| `@prisma/orm-family-<family>` | a family |
| `@prisma/orm-target-<database>` | a database target[^POS-49683] |

None of these packages brings a command.[^POS-93628] `@prisma/orm-toolchain` has the ORM's commands as code, and the `prisma` tool, which comes from another repository, runs them. So users have one command for all of Prisma's products.

## A deprecated name keeps working until the next major version

This is true of what is Generally Available: the new name is added beside the old one, and the old one is marked as deprecated.[^POS-14672] Internal code is changed outright, without a layer that keeps the old form alive.[^POS-32022] The same applies to what isn't Generally Available. There, only two kinds of names are kept until the next major version ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)):

- **The old name of a function that moves up a level,** for example from `ea_search` to `preview_search`, if it is still called in the same way.[^POS-99804]
- **Names on which Prisma's own extensions rely.** They are on a list, because the extension for Supabase uses them.[^POS-54583]
