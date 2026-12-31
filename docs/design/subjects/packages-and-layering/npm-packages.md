---
type: Subject Page
title: "Prisma ORM's npm packages"
description: "Which npm packages Prisma ORM consists of, and why an application lists some that its code hardly ever imports: the package that it imports for its database, the platform packages beneath it, why there may be only one copy of each, peer dependencies, which releases work together, and on which packages an extension is built. For example: an extension that Prisma publishes works with later releases if it uses only what is Generally Available. What a package offers under its entry points is explained on \"What a published package contains\", and how long a version is supported on \"Versions and support\"."
x-belongs-to: /design/subjects/packages-and-layering.md
x-presents: [POS-48633]
---

# Prisma ORM's npm packages

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

Your application imports Prisma ORM from one npm package for its database,[^POS-46241] and also lists a few *platform packages* beneath it in its `package.json`, although its code hardly ever imports them.[^POS-13140] You list them because each may exist only once in an application, and only the application can make sure of that[^POS-42555].

[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Scope:* Every database, for example `@prisma/orm-mysql`. The exception is an application that replaces a part of its target (POS-838600). *Explained in:* [Glossary](../../glossary.md#facade), [Databases](../databases.md#you-usually-import-one-package-such-as-prismaorm-mysql), [Adding a database: Adding a database](../databases/adding-a-database.md#adding-a-database), [Adding a database: Applications usually import Prisma ORM from your facade](../databases/adding-a-database.md#applications-usually-import-prisma-orm-from-your-facade), [Packages and layering](../packages-and-layering.md#internal-packages-are-published-together-in-a-few-larger-ones)
[^POS-13140]: **POS-13140.** An application must list the facade and all packages that the facade needs in its own `package.json`. *Scope:* Every application with a facade, also for the library of its database. One that connects the parts itself lists the platform packages without a facade. `@prisma/cli-engine` isn't listed, because the `prisma` tool brings it in the version that it needs, and a line of the application's own would stay at the old one when `prisma` is updated. The exception is a Yarn project with `nmHoistingLimits: dependencies`. *Explained in:* [Glossary](../../glossary.md#facade), [What a published package contains: With your own adapter, you assemble the client yourself](published-packages.md#with-your-own-adapter-you-assemble-the-client-yourself), [What a published package contains: An application needn't list `@prisma/cli-engine`, because `prisma` brings it](published-packages.md#an-application-neednt-list-prismacli-engine-because-prisma-brings-it)
[^POS-42555]: **POS-42555.** An application must have only one copy of each platform package. Two copies of the framework, for example, break it, because only the copy that has marked a value of a data type can read the mark. *Scope:* Every application, for the code that exchanges values with it. Prisma Composer loads a second copy on purpose, and hands none of its values to the application. *Explained in:* [Glossary: Target package](../../glossary.md#target-package), [Glossary: Platform package](../../glossary.md#platform-package), [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies), [What a published package contains](published-packages.md#no-code-is-published-in-two-packages)

Two further kinds of packages are published for applications,[^POS-94291] and you add them if you need them: [extensions](../extensions.md), and integrations with other libraries, such as `@prisma/orm-better-auth` for Better Auth.

[^POS-94291]: **POS-94291.** Facades, extensions and library integrations are published for applications, and platform packages for authors of extensions. *Scope:* Every published package. Whoever writes a database target also builds on platform packages. An application lists the platform packages, but its code hardly imports from them.

These are the lines that Prisma ORM needs in the `package.json` of an application on PostgreSQL. This application also uses pgvector, an addition to PostgreSQL for vector search, and Prisma ORM's extension for it:

```json
{
  "dependencies": {
    "@prisma/orm-postgres": "^8.4.0",
    "@prisma/orm-framework": "^8.4.0",
    "@prisma/orm-family-sql": "^8.4.0",
    "@prisma/orm-target-postgres": "^8.4.0",
    "@prisma/orm-toolchain": "^8.4.0",
    "pg": "^8.22.0",
    "@types/pg": "^8.20.0",
    "temporal-polyfill": "^1.0.8",
    "@prisma/orm-extension-pgvector": "8.3.0"
  },
  "devDependencies": {
    "prisma": "^8.4.0"
  }
}
```

Its code imports only two of our packages, the first one and the extension:

```ts
import postgres from '@prisma/orm-postgres/runtime';
import pgvector from '@prisma/orm-extension-pgvector/runtime';

export const db = postgres({ contract, extensions: [pgvector] });
```

[^POS-18800]

[^POS-18800]: **POS-18800.** An application must import extensions and library integrations from their own packages, and not from the facade. *Scope:* Every extension and library integration that is published as a package. The ORM client belongs to the extensions domain, but applications get it from the facade.

`prisma orm init`, the command that sets up a project, writes all of these lines except the one for the extension.[^POS-96567] `pg` is the library that connects to PostgreSQL, `@types/pg` has the types for it, and Prisma ORM uses `temporal-polyfill` for dates and times. The extension is fixed at `8.3.0` here only to show that an extension from release 8.3 works with packages from release 8.4 ([why](#our-extensions-accept-later-releases-of-the-same-major-version)).

[^POS-96567]: **POS-96567.** `orm init` must write the lines in `package.json` for the facade, for all packages that the facade needs, and for `prisma`. *Scope:* Every run that sets up a project, except with `--skip-install`, where the facade and the packages that it needs must be installed already. It leaves out `@prisma/cli-engine`. It keeps the lines that the project has already for the facade and the packages that the facade needs. The line for `prisma` gets the same kind of range as those for `@prisma/orm-toolchain` and `@prisma/orm-framework`. If these two differ in kind, or one is missing or is a `catalog:` or `workspace:` line, the command leaves the line for `prisma` as the package manager wrote it, and warns. Only a project that lists a package of Prisma Composer is different: there, the command makes every Prisma line exact, at the installed version, also those that the project has already and the one for `prisma`. Even there, it leaves a line as it is, and warns, if the line is for a package that the facade needs but at a version that doesn't fit, or if it can't read which version is installed. In a project that keeps its Prisma 7 schema, the same rules hold, and the command also moves the packages of Prisma 7. *Explained in:* [Setting up a project](../command-line/setting-up-a-project.md#orm-init-installs-the-database-package-before-it-writes-your-files)

## An application imports from one package for its database, such as `@prisma/orm-postgres`

The package that an application imports for its database is called the *[facade](../../glossary.md#facade)*. It contains little code of its own: it connects the parts for this database to a client, and passes on under its own name what an application needs from them.[^POS-85051] The parts are in the four *[platform packages](../../glossary.md#platform-package)*:

[^POS-85051]: **POS-85051.** The facade of a database must connect the parts for this database, and offer everything that the code of an application needs from them. *Scope:* Every facade. An application imports from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, in code that does the work of an extension, if it replaces a part, such as the adapter, or in a test that calls the planner or the runner for migrations by hand. Two classes are missing in it so far (POS-441814). *Explained in:* [What a published package contains](published-packages.md#as-a-rule-only-a-facade-re-exports-names-from-other-packages)

| Platform package | What is in it |
| --- | --- |
| `@prisma/orm-framework` | What serves every database, and helpers that the support for several databases shares[^POS-76319] |
| `@prisma/orm-family-sql` | What the SQL databases have in common, with the query builder and the ORM client. For MongoDB, there is `@prisma/orm-family-mongo` |
| `@prisma/orm-target-postgres` | What is particular to PostgreSQL |
| `@prisma/orm-toolchain` | The code behind the commands, such as the one that writes the contract[^POS-58908] |

[^POS-76319]: **POS-76319.** The code that several targets share must be published in `@prisma/orm-framework`. *Scope:* The code in `packages/3-targets/0-shared`, such as the logic for dates and decimal numbers. The package of every target depends on the framework, so there is one copy. *Explained in:* [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside), [What a published package contains](published-packages.md#no-code-is-published-in-two-packages)
[^POS-58908]: **POS-58908.** The framework must be published as two packages: its layer `tooling` as `@prisma/orm-toolchain`, and the rest as `@prisma/orm-framework`. *Scope:* The framework. `@prisma/orm-framework` also contains the code that several targets share. *Explained in:* [What a published package contains: No code is published in two packages](published-packages.md#no-code-is-published-in-two-packages), [What a published package contains: All published packages are in the `@prisma` scope](published-packages.md#all-published-packages-are-in-the-prisma-scope)

Your own code may import from a platform package only for a few purposes: for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as [the adapter](published-packages.md#with-your-own-adapter-you-assemble-the-client-yourself). A test that calls the planner or the runner for migrations by hand may do so, too.[^POS-49155] The facade is to offer everything else that an application needs.[^POS-85051] Two classes are missing there: `SqlQueryError` and `SqlConnectionError`, by which you [recognize that a query has failed in the database](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database), can be imported only from the package of the SQL family[^POS-441814].

[^POS-49155]: **POS-49155.** The code of an application may import from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as the adapter. *Scope:* Every application. A test that calls the planner or the runner for migrations by hand may import from them, too. Two classes for errors of queries, `SqlQueryError` and `SqlConnectionError`, have to be imported from there, because the facade lacks them (POS-441814). *Explained in:* [Glossary](../../glossary.md#platform-package), [What a published package contains](published-packages.md#as-a-rule-only-a-facade-re-exports-names-from-other-packages)
[^POS-441814]: **POS-441814.** An application has to import `SqlQueryError` and `SqlConnectionError` from the package of the SQL family, because the facade lacks them. *Scope:* Every application on a SQL database, although the facade is meant to offer everything that the code of an application needs (POS-85051). *Explained in:* [Errors](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database)

There are few published packages so that everybody can tell which are meant for them.[^POS-471775] Prisma ORM's code consists of many small [internal packages](../packages-and-layering.md). When each of them was published, users couldn't see which were for applications, and an application needed more than a dozen ([ADR 242](../../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)).

[^POS-471775]: **POS-471775.** Prisma ORM must be published in few packages, so that everybody can tell which ones are meant for them. *Scope:* Every package of Prisma ORM. Its code consists of many internal packages, which aren't published (POS-19733).

## An application must have only one copy of Prisma ORM's packages

Two copies of a platform package break an application, because one refuses the values of the other.[^POS-42555] When the framework creates a value of a database type, such as the default of a `vector` column, it marks the value. The mark is a private field of a JavaScript class. Such a field can be read only by the same copy of the class that has written it, and a second copy of the same code counts as another class.

A second copy could come with an extension. If the one for pgvector had brought a framework of its own, there would be two after the application's update to 8.4:

```text
node_modules/
├── @prisma/orm-framework               8.4.0
└── @prisma/orm-extension-pgvector      8.3.0
    └── node_modules/
        └── @prisma/orm-framework       8.3.0
```

The error that follows doesn't show its cause. One copy creates a `vector`, and the other finds no mark and refuses it. An application that is type-checked doesn't even compile, because TypeScript takes the two classes for different types. In both cases, the message speaks of a wrong value or type, and not of a second copy[^POS-374563] ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

[^POS-374563]: **POS-374563.** If an error about a wrong value or type has no visible cause, a team should look for a second copy of a platform package, because such an error doesn't name the copy. *Scope:* Every application with two copies: one that is type-checked doesn't compile, and otherwise a value such as a `vector` is refused when it is used. The `prisma` tool is the exception, because its error names both copies (POS-92231).

If you suspect a second copy, one of these commands shows which package has brought each copy of the framework:

```bash
npm ls @prisma/orm-framework
pnpm why @prisma/orm-framework
bun why @prisma/orm-framework
```

You get back to one copy of each package in three steps:

1. List the facade, and every package of Prisma ORM that it or an extension requires, in the application's own `package.json`.
2. Bring all of them, and `prisma`, to releases that [fit together](#our-extensions-accept-later-releases-of-the-same-major-version).
3. Install again. If a package stays at another version, something holds it there, such as an override in `package.json` or the lockfile. Remove this first[^POS-937514].

[^POS-937514]: **POS-937514.** To get back to one copy of each package, the team has to list every package of Prisma ORM that the facade or an extension requires in the application's own `package.json`, bring all of them and `prisma` to releases that fit together, and install again. *Scope:* Every application with a second copy, unless this is a `prisma` that is installed globally: then it is enough to run the application's own. If a package stays at another version, something holds it there, such as an override or the lockfile, and has to be removed first.

So that a second copy can't come from our own packages, each piece of our code is published in one package, and in no other.[^POS-79974] The facade doesn't contain the code of the platform packages, but only refers to it[^POS-92443].

[^POS-79974]: **POS-79974.** The code of an internal package must be published in only one package, and others must refer to it. *Scope:* Every internal package. *Explained in:* [What a published package contains: What a published package contains](published-packages.md#what-a-published-package-contains), [What a published package contains: No code is published in two packages](published-packages.md#no-code-is-published-in-two-packages)
[^POS-92443]: **POS-92443.** A facade must contain no copy of the code of other packages, but only refer to it. *Scope:* Every facade, so that an application has one copy, and can replace a part. *Explained in:* [What a published package contains](published-packages.md#with-your-own-adapter-you-assemble-the-client-yourself)

## The application lists our packages, because they are peer dependencies

The facade, the platform packages and all extensions name the packages of Prisma ORM that they need as *peer dependencies*.[^POS-68539] This means: use the copy that the application has.[^POS-31174] An ordinary dependency would allow the package manager to install a copy for one package alone, as soon as the versions don't fit.

[^POS-68539]: **POS-68539.** The packages of Prisma ORM must name each other as peer dependencies, and never as ordinary ones. *Scope:* Every published package that an application installs. The `prisma` tool, which is a program, brings its own packages.
[^POS-31174]: **POS-31174.** An extension must list the packages of Prisma ORM that its code uses, and no others, as peer dependencies. *Scope:* Every extension, because Prisma ORM doesn't accept a value that a second copy of its packages has created. *Explained in:* [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

The application lists these packages because package managers don't agree on what to do otherwise. Yarn doesn't install a peer dependency that the application hasn't listed, and the others choose a version, each in its own way.[^POS-13140] With a line in the application's `package.json`, all of them install the same one. The line for `pg` is there for the same reason[^POS-56197].

[^POS-56197]: **POS-56197.** The library for a database, such as `pg` or `mongodb`, must be a peer dependency, which the application lists itself. *Scope:* Every such library, so that the application sees and chooses the version. *Explained in:* [Adding a database](../databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages)

The toolchain is listed under `dependencies`, and not under `devDependencies`, because the facade needs it, too. The application's config imports the facade, and the facade uses the toolchain for it.[^POS-205567] The SQL family and the target use parts of it as well. It is still a package of its own, because we aim for a deployed application that doesn't load it[^POS-46190].

[^POS-205567]: **POS-205567.** An application must list `@prisma/orm-toolchain` under `dependencies`, and not under `devDependencies`. *Scope:* Every application with a facade, because its config imports the facade, which needs the toolchain, and so do the SQL family and the target.
[^POS-46190]: **POS-46190.** A deployed application is meant not to load `@prisma/orm-toolchain`. *Scope:* Every application, because the commands need large libraries, such as a code formatter. This isn't so yet: families and targets still depend on it. *Explained in:* [What a published package contains](published-packages.md#no-code-is-published-in-two-packages)

The package manager reports versions that don't fit together. npm refuses to install them. pnpm, Yarn and Bun go ahead and print a warning, so read a warning about a peer dependency on one of our packages[^POS-368708] ([one is harmless](published-packages.md#an-application-neednt-list-prismacli-engine-because-prisma-brings-it)).

[^POS-368708]: **POS-368708.** A team should read a warning of its package manager about a peer dependency on one of Prisma ORM's packages, because it can mean that the versions don't fit together. *Scope:* Applications with pnpm, Yarn or Bun, which print a warning and go ahead, while npm refuses to install. The warning about `@prisma/cli-engine` is harmless. *Explained in:* [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [What a published package contains](published-packages.md#an-application-neednt-list-prismacli-engine-because-prisma-brings-it)

An application on MariaDB lists two packages more. Its facade and its target package are built on those for MySQL, so these have to be there as well.[^POS-13140]

Several applications in one repository should be on the same release of Prisma ORM. Otherwise npm can still install two copies for one of them, and so can Bun in its hoisted mode, in which it puts all packages into one common folder. pnpm, Yarn, and Bun in its isolated mode don't do this.[^POS-10541]

[^POS-10541]: **POS-10541.** The applications in a monorepo should be on the same release of Prisma ORM. *Scope:* Monorepos that use npm, or Bun in its hoisted mode, because one of the applications can otherwise get two copies. Other package managers give each application one copy.

## The `prisma` command stops if it finds a second copy

`prisma`, the tool that runs the commands, works only with the application's own copy of the packages.[^POS-92231] It serves all of Prisma's products and is published from another repository, and it brings the framework and the toolchain in one exact version. If this is the version that the application has, the package manager normally installs one copy for both.

[^POS-92231]: **POS-92231.** `prisma` must refuse the commands of Prisma ORM if it has a copy of their packages beside the application's, and its error must name both copies and say how to get to a single one. *Scope:* Every project, also if both copies have the same version, because Prisma ORM doesn't recognize the values in a config that another copy has made. *Explained in:* [Setting up a project](../command-line/setting-up-a-project.md#orm-init-installs-the-database-package-before-it-writes-your-files), [Writing a command](../command-line/writing-a-command.md#the-commands-dont-depend-on-the-name-of-the-prisma-tool)

If there are two copies, `prisma` stops before it runs a command of Prisma ORM. It would have to work with the application's config, whose values come from the application's copy, and it could write files that the application's packages can't read. The error names both copies, and says how to get to one[^POS-92231]:

- If you have started a `prisma` that is installed globally, run the application's own instead.[^POS-92231][^POS-937514]
- If the versions differ, be it only in the last number, update `prisma` and the application's packages together.
- If the versions are the same, there are two installations of the same version. Often one of them is the global one.

## Our extensions accept later releases of the same major version

An extension that Prisma publishes accepts all later releases of the same major version if it uses only what is Generally Available.[^POS-48633] For the extensions of others, this is a recommendation, because their maintainers decide, so look at the range of such an extension before you update.[^POS-341479]

[^POS-48633]: **POS-48633.** An extension or a library integration that uses only what is Generally Available must accept all later releases of the same major version of Prisma ORM. *Scope:* Every extension and library integration that Prisma publishes, from the release on that has everything it needs. The exception is a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. For those of others, it is a recommendation, because their maintainers decide. *Explained in:* [Library integrations](../extensions/connecting-another-library.md#the-applications-developers-change-the-librarys-models-and-tables), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases)
[^POS-341479]: **POS-341479.** Before a team updates Prisma ORM, it should look at which releases its extensions accept, and update an extension that accepts only one release together with the packages of Prisma ORM. *Scope:* Every application with extensions. Those of other authors choose their range themselves, and one that uses an unfinished package, as an extension for SQLite does at release 8.0, accepts this package only from one release.

The facade accepts only the platform packages of its own release.[^POS-96835] A release gives all our packages the same first two numbers, whether or not they have changed[^POS-87437]: release 8.4 consists of the packages that begin with `8.4`. This is what the two accept in the example:

[^POS-96835]: **POS-96835.** A facade and the platform packages must accept each other only from the same release. *Scope:* Every facade and platform package, by the ranges of their peer dependencies.
[^POS-87437]: **POS-87437.** A release must publish all packages with the same release number, whether or not they have changed. *Scope:* Every published package of Prisma ORM. The release number is the major and minor version, such as `8.4`. A single package can later get a fix with a version of its own. *Explained in:* [Glossary](../../glossary.md#release-number)

```text
@prisma/orm-postgres 8.4.0              "@prisma/orm-framework": "~8.4.0"    any 8.4
@prisma/orm-extension-pgvector 8.3.0    "@prisma/orm-framework": "^8.3.0"    8.3 and any later 8
```

The application has 8.4.0, which both accept, so it could keep the extension when it was updated.[^POS-48633] In the application itself, all lines for the facade and the platform packages say `^8.4.0`, so that one update moves all of them to the next release[^POS-96567].

The extension can rely on later releases because Prisma ORM keeps what is *Generally Available* compatible until the next major version, apart from a few documented exceptions.[^POS-12519] The facade doesn't have to accept other releases, because the packages of one release are published and tested together[^POS-96835].

[^POS-12519]: **POS-12519.** What is Generally Available in Prisma ORM's packages must stay compatible for extensions within a major version. *Scope:* Every extension, apart from the exceptions that the versioning policy lists. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases)

What isn't finished may change in the next release,[^POS-256224] and shows this in its version or its name.[^POS-73625] The version of an unfinished package has a suffix, as in `8.4.0-ea.0` for Early Access, the lowest of three such levels.[^POS-23805] In a finished package, the name of an unfinished function begins with its level, as in `preview_search` ([Versions and support](../../../oss/versioning.md)).

[^POS-256224]: **POS-256224.** What isn't Generally Available may change in the next minor release. *Scope:* Every package, function, method, option or type of Prisma ORM that shows a lower level in its version or its name. The exception is what Prisma has promised to keep for its own extensions (POS-54583). *Explained in:* [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases)
[^POS-73625]: **POS-73625.** What isn't Generally Available yet must show it in the version of its package or in its name, and not by a switch in the core. *Scope:* Every package that is published from Prisma ORM's repository, and everything that such a package exports, such as a function, a method, an option or a type, for example `preview_search`. A member of something that shows a lower level in its name, such as a method of a class `Ea_Session`, has at most that level and needs no level word of its own. An entry point and a capability have the level of their package. A flag, an environment variable and an error code belong to the command or function that uses them. How a command shows its level is decided in the design of the `prisma` tool. The version of a development build, such as `8.4.0-dev.1`, shows no level. For packages that somebody else publishes, it is a recommendation. *Explained in:* [Glossary](../../glossary.md#maturity-level), [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma)
[^POS-23805]: **POS-23805.** The version of a package must show its maturity level after the release number. *Scope:* Every published package of a release. One that is Generally Available has a plain version, such as `8.4.0`. The versions of development builds show no level. *Explained in:* [Glossary](../../glossary.md#maturity-level)

Whether an extension accepts later releases depends on what it uses, and not on how finished it is itself.[^POS-25242] The extension for pgvector uses nothing unfinished. One for SQLite needs SQLite's target package, which is at Early Access at release 8.0. As long as this is so, the extension accepts this package only from one release, and an application has to update both together.[^POS-341479] A development build, such as `8.4.0-dev.1`, also accepts our packages only from the same build[^POS-48633].

[^POS-25242]: **POS-25242.** An extension or a library integration that uses a package which isn't Generally Available must accept this package only within one minor version. *Scope:* Every extension and library integration that Prisma publishes, except a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. The range names the level, such as `~8.3.0-ea.0`, because `~8.3.0` accepts no version with such a suffix. For packages that are Generally Available, its range stays wide, because it may use an unfinished function of such a package only if the function is on a list that Prisma keeps. Within a major version, names are only added to this list, and those on it keep working. For those of others, all of this is a recommendation, except the list: if they use an unfinished function in a package that is Generally Available, the range for this package should be one such as `~8.3.0`, which still accepts 8.3.1. *Explained in:* [Library integrations](../extensions/connecting-another-library.md#the-applications-developers-change-the-librarys-models-and-tables), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

## An extension is built on the platform packages, not on a facade

If you write an extension, you normally name the platform packages that it needs, and no facade.[^POS-35551] The extension for pgvector adds something to PostgreSQL, so it uses the framework, the SQL family and PostgreSQL's target package. An extension that works with every database, such as our cache for the results of queries, uses the framework alone. If you write the support for a further database, you build on these packages, too[^POS-84975].

[^POS-35551]: **POS-35551.** An extension must build on those of Prisma ORM's published platform packages that it needs, and never on a package named `@internal/…`. *Scope:* Every extension outside of Prisma ORM's repository. The platform packages are `@prisma/orm-framework`, `@prisma/orm-toolchain`, and those of a family or a target. An extension that works with every database, such as a cache, needs none for a family or a target. *Explained in:* [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages)
[^POS-84975]: **POS-84975.** Support for a further database must be built on the platform packages. *Scope:* Every database whose support is written outside Prisma's repository. A target in the repository consists of internal packages. If the database is like one that has a target, the new target extends that one. *Explained in:* [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)

An extension leaves the facade out because it extends the database, and that is the target package. Others can publish a facade of their own for the same database, and the extension should work with that one as well.[^POS-93595] The exception is an extension that extends the client or the runtime of a facade. It is built on this facade, and works only with it, as our extension for Supabase does with PostgreSQL's.

[^POS-93595]: **POS-93595.** An extension must not depend on a package that applications import for their database, such as `@prisma/orm-postgres`. *Scope:* Every extension, because others can publish such a package, too, and the extension should work with each. The exception is an extension that extends the client or the runtime of such a package, as the one for Supabase does: it names this package as a peer dependency, and works only with it. On PostgreSQL, this is `@prisma/orm-postgres`, because the extension extends a class of this package. *Explained in:* [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

[Publishing an extension](../extensions/publishing-an-extension.md) says what you write into its `package.json`, and what Prisma's own extensions may do differently.
