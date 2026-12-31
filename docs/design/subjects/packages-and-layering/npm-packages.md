---
type: Subject Page
title: "Prisma ORM's npm packages"
description: "Which npm packages Prisma ORM consists of, and why an application lists some that its code hardly ever imports: the package that it imports for its database, the platform packages beneath it, why there may be only one copy of each, peer dependencies, which releases work together, and on which packages an extension is built. For example: an extension that Prisma publishes works with later releases if it uses only what is Generally Available. What a package offers under its entry points is explained on \"What a published package contains\", and how long a version is supported on \"Versions and support\"."
x-belongs-to: /design/subjects/packages-and-layering.md
---

# Prisma ORM's npm packages

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

Your application imports Prisma ORM from one npm package for its database, and also lists a few *platform packages* beneath it in its `package.json`, although its code hardly ever imports them. You list them because each may exist only once in an application, and only the application can make sure of that.

Two further kinds of packages are published for applications, and you add them if you need them: [extensions](../extensions.md), and integrations with other libraries, such as `@prisma/orm-better-auth` for Better Auth.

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

`prisma orm init`, the command that sets up a project, writes all of these lines except the one for the extension. `pg` is the library that connects to PostgreSQL, `@types/pg` has the types for it, and Prisma ORM uses `temporal-polyfill` for dates and times. The extension is fixed at `8.3.0` here only to show that an extension from release 8.3 works with packages from release 8.4 ([why](#our-extensions-accept-later-releases-if-they-use-only-what-is-generally-available)).

## An application imports from one package for its database, such as `@prisma/orm-postgres`

The package that an application imports for its database is called the *[facade](../../glossary.md#facade)*. It contains little code of its own: it connects the parts for this database to a client, and passes on under its own name what an application needs from them. The parts are in the four *[platform packages](../../glossary.md#platform-package)*:

| Platform package | What is in it |
| --- | --- |
| `@prisma/orm-framework` | What serves every database, and helpers that the support for several databases shares |
| `@prisma/orm-family-sql` | What the SQL databases have in common, with the query builder and the ORM client. For MongoDB, there is `@prisma/orm-family-mongo` |
| `@prisma/orm-target-postgres` | What is particular to PostgreSQL |
| `@prisma/orm-toolchain` | The code behind the commands, such as the one that writes the contract |

Your own code may import from a platform package only for a few purposes: for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as [the adapter](published-packages.md#if-you-replace-the-adapter-you-create-the-client-from-the-parts-of-the-target-yourself). A test that calls the planner or the runner for migrations by hand may do so, too. The facade is to offer everything else that an application needs. Two classes are missing there: `SqlQueryError` and `SqlConnectionError`, by which you [recognize that a query has failed in the database](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database), can be imported only from the package of the SQL family.

There are few published packages so that everybody can tell which are meant for them. Prisma ORM's code consists of many small [internal packages](../packages-and-layering.md). When each of them was published, users couldn't see which were for applications, and an application needed more than a dozen ([ADR 242](../../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)).

## An application must have exactly one copy of each Prisma ORM package beneath the one that it imports, such as the framework

Two copies of a platform package break an application, because one refuses the values of the other. When the framework creates a value of a database type, such as the default of a `vector` column, it marks the value. The mark is a private field of a JavaScript class. Such a field can be read only by the same copy of the class that has written it, and a second copy of the same code counts as another class.

A second copy could come with an extension. If the one for pgvector had brought a framework of its own, there would be two after the application's update to 8.4:

```text
node_modules/
├── @prisma/orm-framework               8.4.0
└── @prisma/orm-extension-pgvector      8.3.0
    └── node_modules/
        └── @prisma/orm-framework       8.3.0
```

The error that follows doesn't show its cause. One copy creates a `vector`, and the other finds no mark and refuses it. An application that is type-checked doesn't even compile, because TypeScript takes the two classes for different types. In both cases, the message speaks of a wrong value or type, and not of a second copy ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

If you suspect a second copy, one of these commands shows which package has brought each copy of the framework:

```bash
npm ls @prisma/orm-framework
pnpm why @prisma/orm-framework
bun why @prisma/orm-framework
```

You get back to one copy of each package in three steps:

1. List the facade, and every package of Prisma ORM that it or an extension requires, in the application's own `package.json`.
2. Bring all of them, and `prisma`, to releases that [fit together](#our-extensions-accept-later-releases-if-they-use-only-what-is-generally-available).
3. Install again. If a package stays at another version, something holds it there, such as an override in `package.json` or the lockfile. Remove this first.

So that a second copy can't come from our own packages, each piece of our code is published in one package, and in no other. The facade doesn't contain the code of the platform packages, but only refers to it.

## Our packages name each other as peer dependencies, so the application lists them

The facade, the platform packages and all extensions name the packages of Prisma ORM that they need as *peer dependencies*. This means: use the copy that the application has. An ordinary dependency would allow the package manager to install a copy for one package alone, as soon as the versions don't fit.

The application lists these packages because package managers don't agree on what to do otherwise. Yarn doesn't install a peer dependency that the application hasn't listed, and the others choose a version, each in its own way. With a line in the application's `package.json`, all of them install the same one. The line for `pg` is there for the same reason.

The toolchain is listed under `dependencies`, and not under `devDependencies`, because the facade needs it, too. The application's config imports the facade, and the facade uses the toolchain for it. The SQL family and the target use parts of it as well. It is still a package of its own, because we aim for a deployed application that doesn't load it.

The package manager reports versions that don't fit together. npm refuses to install them. pnpm, Yarn and Bun go ahead and print a warning, so read a warning about a peer dependency on one of our packages ([one is harmless](published-packages.md#normally-an-application-doesnt-list-prismacli-engine-because-the-prisma-tool-brings-it)).

An application on MariaDB lists two packages more. Its facade and its target package are built on those for MySQL, so these have to be there as well.

Several applications in one repository should be on the same release of Prisma ORM. Otherwise npm can still install two copies for one of them, and so can Bun in its hoisted mode, in which it puts all packages into one common folder. pnpm, Yarn, and Bun in its isolated mode don't do this.

## The `prisma` command stops if it finds a second copy

`prisma`, the tool that runs the commands, works only with the application's own copy of the packages. It serves all of Prisma's products and is published from another repository, and it brings the framework and the toolchain in one exact version. If this is the version that the application has, the package manager normally installs one copy for both.

If there are two copies, `prisma` stops before it runs a command of Prisma ORM. It would have to work with the application's config, whose values come from the application's copy, and it could write files that the application's packages can't read. The error names both copies, and says how to get to one:

- If you have started a `prisma` that is installed globally, run the application's own instead.
- If the versions differ, be it only in the last number, update `prisma` and the application's packages together.
- If the versions are the same, there are two installations of the same version. Often one of them is the global one.

## Our extensions accept later releases if they use only what is Generally Available

An extension that Prisma publishes accepts all later releases of the same major version if it uses only what is Generally Available. For the extensions of others, this is a recommendation, because their maintainers decide, so look at the range of such an extension before you update.

The facade accepts only the platform packages of its own release. A release gives all our packages the same first two numbers, whether or not they have changed: release 8.4 consists of the packages that begin with `8.4`. This is what the two accept in the example:

```text
@prisma/orm-postgres 8.4.0              "@prisma/orm-framework": "~8.4.0"    any 8.4
@prisma/orm-extension-pgvector 8.3.0    "@prisma/orm-framework": "^8.3.0"    8.3 and any later 8
```

The application has 8.4.0, which both accept, so it could keep the extension when it was updated. In the application itself, all lines for the facade and the platform packages say `^8.4.0`, so that one update moves all of them to the next release.

The extension can rely on later releases because Prisma ORM keeps what is *Generally Available* compatible until the next major version, apart from a few documented exceptions. The facade doesn't have to accept other releases, because the packages of one release are published and tested together.

What isn't finished may change in the next release, and shows this in its version or its name. The version of an unfinished package has a suffix, as in `8.4.0-ea.0` for Early Access, the lowest of three such levels. In a finished package, the name of an unfinished function begins with its level, as in `preview_search` ([Versions and support](../../../oss/versioning.md)).

Whether an extension accepts later releases depends on what it uses, and not on how finished it is itself. The extension for pgvector uses nothing unfinished. One for SQLite needs SQLite's target package, which is at Early Access at release 8.0. As long as this is so, the extension accepts this package only from one release, and an application has to update both together. A development build, such as `8.4.0-dev.1`, also accepts our packages only from the same build.

## As a rule, an extension is built on the framework, a family or a target, and not on the package that applications import for their database

If you write an extension, you normally name the platform packages that it needs, and no facade. The extension for pgvector adds something to PostgreSQL, so it uses the framework, the SQL family and PostgreSQL's target package. An extension that works with every database, such as our cache for the results of queries, uses the framework alone. If you write the support for a further database, you build on these packages, too.

An extension leaves the facade out because it extends the database, and that is the target package. Others can publish a facade of their own for the same database, and the extension should work with that one as well. The exception is an extension that extends the client or the runtime of a facade. It is built on this facade, and works only with it, as our extension for Supabase does with PostgreSQL's.

[Publishing an extension](../extensions/publishing-an-extension.md) says what you write into its `package.json`, and what Prisma's own extensions may do differently.
