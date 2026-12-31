---
type: Subject Page
title: "Publishing an extension"
description: "What you write into the `package.json` of an extension that others install: how it refers to Prisma ORM's packages, which releases of them it accepts, and which version and name it has. Also what happens if a later release of Prisma ORM brings a function of the same name as yours. For example: if PostgreSQL's support adds one for the same type, an application doesn't start until you have renamed yours. How you write an extension is explained on Writing an extension."
x-belongs-to: /design/subjects/extensions.md
---

# Publishing an extension

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

When you publish an extension, you state in its `package.json` which packages of Prisma ORM it needs, and which releases of them it works with. Together with the names of your functions, this decides whether your extension works in applications that you don't know, and goes on working when they update.

Each application combines extensions by different authors, and updates each at another time, so nobody can test all combinations. The rules on this page make most of them work. Where two packages can't work together, the application learns it in most cases when it installs them, when a command loads its config, or when it starts, and not from a wrong result.

If your extension stays in your application's own repository, only the two sections on names concern you.

## An extension uses the application's copy of the platform packages

You name Prisma ORM's packages as *peer dependencies*. The package manager then installs no copy for your extension, and your code uses the one that the application has. If there were two copies, one would refuse the values that the other has created, and the message wouldn't show the cause ([Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#an-application-must-have-exactly-one-copy-of-each-prisma-orm-package-beneath-the-one-that-it-imports-such-as-the-framework)).

This is the `package.json` of an extension `stats`, which adds the aggregate `statsStddev` from [Writing an extension](writing-an-extension.md). It was built with release 8.3 of Prisma ORM:

```json
{
  "name": "prisma-orm-stats",
  "version": "8.3.0",
  "type": "module",
  "keywords": ["prisma-orm-extension"],
  "files": ["dist"],
  "exports": {
    "./control": "./dist/control.js",
    "./runtime": "./dist/runtime.js"
  },
  "peerDependencies": {
    "@prisma/orm-family-sql": "^8.3.0"
  },
  "devDependencies": {
    "@prisma/orm-family-sql": "~8.3.0"
  }
}
```

Of our packages, you name each that your code uses, and no other. These are the platform packages: `@prisma/orm-framework`, `@prisma/orm-toolchain`, and those of a family or a target. You name them again under `devDependencies`, for your own build and tests, but with a tilde. With `^8.3.0`, the package manager would install the newest release for you, such as 8.6. You could then use something that release 8.3 doesn't have yet, without noticing that your range promises too much. Packages named `@internal/…` aren't published, so you can't use them.

Don't name the package from which an application imports its client, such as `@prisma/orm-postgres`. Others can publish one for the same database, and your extension should work with theirs, too. Only an extension that extends the client or the runtime of that package names it, as a peer dependency, and then works only with this package. Our extension for Supabase is one ([Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)).

The package contains only ES modules, and no dependency that is CommonJS. The one exception is the library for the database, such as `pg`. If you need it, you name it as a peer dependency, too, because the application chooses it.

If an application's version doesn't fit, npm refuses to install your extension. Other package managers only print a warning.

## An extension accepts later releases as long as it uses only what is Generally Available

What is Generally Available in our packages doesn't break within a major version, apart from a few [documented exceptions](../../../oss/versioning.md#what-stays-compatible). What isn't finished can change in the next minor version. So for each of our packages, the range depends on what you use of it:

| You use | Range | An application on 8.6 |
| --- | --- | --- |
| a package that is Generally Available, and only what is finished in it | `^8.3.0` | keeps your extension as it is |
| a function below that level, such as `preview_search`, in a finished package | `~8.3.0` | needs a new version of your extension |
| a package below that level | `~8.3.0-ea.0` | needs a new version of your extension |

The number is that of the first release with which your extension works. It goes up when you use something that a later release has brought. None of these ranges accepts the next major version, so for release 9.0, you publish a new version in any case.

With the first range, an application can update Prisma ORM without waiting for you. With the others, you publish a new version for each release, but only the package with the unfinished part needs the narrow range. The third range names the level, because `~8.3.0` accepts no version with a suffix such as `-ea.0`.

Release 8.0 has numbers of its own. It begins at `8.0.1`, so you write `^8.0.1` or `~8.0.1-ea.0` ([Versions and support](../../../oss/versioning.md#for-extension-authors)).

These ranges are our recommendation to you. For the extensions that Prisma publishes, they are binding, except in development builds, and with one easier rule. Our extensions may use an unfinished function of a finished package only if it is on a list that we keep, and then keep the wide range. We don't break what is on this list within the major version. We can promise this because both the function and the extension are ours ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).

## An extension's version should show from which release of Prisma ORM it works

We recommend the major and minor number of the first release with which your extension works. `prisma-orm-stats` 8.3.0 needs at least release 8.3. The last number is your own. If your extension isn't finished, use the same suffixes as we do: `-ea.0` for Early Access, `-preview.0` for Preview, and `-rc.0` for a Release Candidate.

This numbering has two costs for you. A new feature of yours that needs no newer release of ours comes as a patch, such as 8.3.1. And once your extension is Generally Available, you can break something only when Prisma ORM has a new major version. You can also choose another way of numbering.

Whatever the number, your own users rely on you in the same way. An extension that is Generally Available breaks something only in a new major version, and offers another way before it removes something. If it has tables, it also ships with each migration the contract that the database satisfies after it ([Writing an extension](writing-an-extension.md#an-extension-with-tables-has-its-own-contract-and-migrations)).

## A function whose name begins with that of its extension, such as `statsStddev`, hardly ever clashes with another

Put the name of your extension in front of the names of your functions, as in `statsStddev`. Neither another extension nor a later release of ours is then likely to use the same one. In most cases, you need no other rule on names. (This section and the next are about extensions for SQL databases.)

Some names are refused from the beginning. For a query function, this happens when a command loads the config and when the client starts, and for an aggregate when the client starts:

- **For a query function:** the names that Prisma ORM's own functions and the methods of a field have in release 8.0, such as `eq`, `ilike` or `sum`. This includes the functions for all SQL databases, so `ilike` is refused on SQLite, too.
- **For an aggregate:** the names of the ORM client's own methods in release 8.0. An aggregate may have the name of one of ours, such as `sum`, if it is for another type.
- **For both:** names that every object or promise in JavaScript has, such as `then`.

These lists don't grow within the major version, because an update could otherwise break an extension that worked.

## If a later release adds a function with the name of yours, queries normally go on calling yours

If we add a function with a name that your extension has already, the queries that call yours normally go on calling it. There is one exception, in the last row, in which the application doesn't start, and one case in which the application itself changes a call, which is explained below. What happens depends on what we add:

| Prisma ORM adds | What happens |
| --- | --- |
| a built-in function, a method of a field, or a method of the ORM client | Yours is called. Ours can't be reached under this name in this application |
| an aggregate that the support for the database brings, while yours is a query function | The same |
| a query function that the support for the database, or one of our own extensions, brings for another type | Both work, and the type of the column decides. If a call through `fns` has a plain value as its first argument, yours is called |
| such a function for the same type as yours | The application doesn't start until you have renamed yours |

**The exception goes against your extension,** because whoever owns a type stays free to add to it. The clash shows when the application starts, or before that, when a command loads the config, and not as a silent change in what a query does ([ADR 342](../../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)). The exception applies wherever nothing tells yours and ours apart. Ours is here one that the support for the database, or one of our own extensions, brings:

- two functions for the same type, two functions for lists, or a function without `self`
- two aggregates for the same type of input
- an aggregate of yours, and a query function of ours with its name
- a query function of yours, and an aggregate that one of our own extensions adds
- two methods under `using` for the same model, which show only when the application starts

If release 8.5 brought an aggregate `stddev` for numbers, `statsStddev` wouldn't be touched. Had you called yours `stddev`, no application could start with both.

**Our own extensions count as a part of Prisma ORM here,** because we release them. So if pgvector's package gains a function that your extension already has for vectors, you have to rename yours. In the other direction, the names that our extensions have in release 8.0, such as `cosineDistance`, aren't refused for yours, if it is for another type. But beside our package, a call through `fns` with a plain value first is then refused as ambiguous, also one that the application has already, such as `fns.cosineDistance([1, 2, 3], …)`. Two extensions by other authors with the same name for different types have the same effect.

**If an application adds your extension later, one kind of call can change without an error.** The rules above are about names that we add. Here, the application has changed something itself. Suppose that pgvector's package has gained a function `similarity` in 8.5, and an application calls it as `fns.similarity([1, 2, 3], …)`, with a plain value first. Then it adds your extension, which has a `similarity` for another type. The call now goes to yours. We accept this, because the call would otherwise have to be refused, also where your extension was there first. A call with a column as its first argument always stays as it was.

## Prisma plans a set of tests for extensions, the conformance kit

The *conformance kit* is meant to be a set of tests that Prisma publishes, with which you can show that your extension describes its part of the contract correctly, and, if it has codecs, that a value comes back from the database as it was written ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md)). It is planned, so for now, you test your extension with your own tests.

## The keyword `prisma-orm-extension` lets people find an extension

List this keyword in your `package.json`. Tools find packages for Prisma ORM by it, and not by their names. We run no registry.

We also recommend the name `prisma-orm-<name>`, or `@scope/prisma-orm-<name>` if you have a scope on npm. If the scope already says what the package is, `@scope/prisma-orm` is enough. The name helps people to recognize the package, and doesn't say of which kind it is, because many do several things ([ADR 308](../../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).
