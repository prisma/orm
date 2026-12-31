---
type: Subject Page
title: "Publishing an extension"
description: "What you write into the `package.json` of an extension that others install: how it refers to Prisma ORM's packages, which releases of them it accepts, and which version and name it has. Also what happens if a later release of Prisma ORM brings a function of the same name as yours. For example: if PostgreSQL's support adds one for the same type, an application doesn't start until you have renamed yours. How you write an extension is explained on Writing an extension."
x-belongs-to: /design/subjects/extensions.md
x-presents: [POS-40765]
---

# Publishing an extension

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

When you publish an extension, you state in its `package.json` which packages of Prisma ORM it needs, and which releases of them it works with. Together with the names of your functions, this decides whether your extension works in applications that you don't know, and goes on working when they update.

Each application combines extensions by different authors, and updates each at another time, so nobody can test all combinations.[^ASM-116609] The rules on this page make most of them work. Where two packages can't work together, the application learns it in most cases when it installs them, when a command loads its config, or when it starts, and not from a wrong result.[^POS-389454]

[^ASM-116609]: **ASM-116609.** Nobody can test all combinations of extensions that applications use, because each application combines extensions by different authors and updates each at another time.
[^POS-389454]: **POS-389454.** If two packages can't work together, the application must learn it when it installs them, when a command loads its config or when it starts, and not from a wrong result. *Scope:* Extensions and Prisma ORM's packages, in most cases. Two methods under `using` with the same name are refused only when the client starts, not by a command. A plain value as the first argument of a call through `fns` can be refused only when the call runs (POS-19707), or go to another function without an error after the application has added an extension (POS-41102).

If your extension stays in your application's own repository,[^POS-46930] only the two sections on names concern you.

[^POS-46930]: **POS-46930.** A team may keep an extension in its own repository, without publishing it. *Scope:* Every extension. *Explained in:* [Glossary](../../glossary.md#extension), [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Writing an extension](writing-an-extension.md#an-extension-lists-what-it-adds-in-two-descriptors)

## An extension uses the application's copy of the platform packages

You name Prisma ORM's packages as *peer dependencies*. The package manager then installs no copy for your extension, and your code uses the one that the application has. If there were two copies, one would refuse the values that the other has created, and the message wouldn't show the cause ([Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#an-application-must-have-only-one-copy-of-prisma-orms-packages)).[^POS-31174]

[^POS-31174]: **POS-31174.** An extension must list the packages of Prisma ORM that its code uses, and no others, as peer dependencies. *Scope:* Every extension, because Prisma ORM doesn't accept a value that a second copy of its packages has created. *Explained in:* [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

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

Of our packages, you name each that your code uses, and no other.[^POS-31174] These are the platform packages: `@prisma/orm-framework`, `@prisma/orm-toolchain`, and those of a family or a target. You name them again under `devDependencies`, for your own build and tests, but with a tilde. With `^8.3.0`, the package manager would install the newest release for you, such as 8.6. You could then use something that release 8.3 doesn't have yet, without noticing that your range promises too much.[^POS-876843] Packages named `@internal/…` aren't published, so you can't use them.[^POS-35551]

[^POS-876843]: **POS-876843.** An extension should list the packages of Prisma ORM that it uses under `devDependencies` as well, within the minor version of the first release with which it works, as with `~8.3.0`. *Scope:* Every published extension, for its own build and tests. With `^8.3.0`, the package manager would install the newest release, and the author wouldn't notice if the extension used something that release 8.3 doesn't have yet. The author of a target does the same (POS-364631).
[^POS-35551]: **POS-35551.** An extension must build on those of Prisma ORM's published platform packages that it needs, and never on a package named `@internal/…`. *Scope:* Every extension outside of Prisma ORM's repository. The platform packages are `@prisma/orm-framework`, `@prisma/orm-toolchain`, and those of a family or a target. An extension that works with every database, such as a cache, needs none for a family or a target. *Explained in:* [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#an-extension-is-built-on-the-platform-packages-not-on-a-facade)

Don't name the package from which an application imports its client, such as `@prisma/orm-postgres`. Others can publish one for the same database, and your extension should work with theirs, too. Only an extension that extends the client or the runtime of that package names it, as a peer dependency, and then works only with this package. Our extension for Supabase is one ([Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)).[^POS-93595]

[^POS-93595]: **POS-93595.** An extension must not depend on a package that applications import for their database, such as `@prisma/orm-postgres`. *Scope:* Every extension, because others can publish such a package, too, and the extension should work with each. The exception is an extension that extends the client or the runtime of such a package, as the one for Supabase does: it names this package as a peer dependency, and works only with it. On PostgreSQL, this is `@prisma/orm-postgres`, because the extension extends a class of this package. *Explained in:* [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#an-extension-is-built-on-the-platform-packages-not-on-a-facade), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

The package contains only ES modules, and no dependency that is CommonJS. The one exception is the library for the database, such as `pg`.[^POS-79720] If you need it, you name it as a peer dependency, too, because the application chooses it[^POS-56197].

[^POS-79720]: **POS-79720.** The package of an extension must contain only ES modules, and have no CommonJS dependencies. *Scope:* Every extension, whoever publishes it. The exception is the library for the database, such as `pg`, which may be CommonJS: it is a peer dependency, and the application chooses it.
[^POS-56197]: **POS-56197.** The library for a database, such as `pg` or `mongodb`, must be a peer dependency, which the application lists itself. *Scope:* Every such library, so that the application sees and chooses the version. *Explained in:* [Adding a database](../databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)

If an application's version doesn't fit, npm refuses to install your extension. Other package managers only print a warning.[^POS-368708]

[^POS-368708]: **POS-368708.** A team should read a warning of its package manager about a peer dependency on one of Prisma ORM's packages, because it can mean that the versions don't fit together. *Scope:* Applications with pnpm, Yarn or Bun, which print a warning and go ahead, while npm refuses to install. The warning about `@prisma/cli-engine` is harmless. *Explained in:* [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies), [What a published package contains](../packages-and-layering/published-packages.md#an-application-neednt-list-prismacli-engine-because-prisma-brings-it)

## An extension that uses only Generally Available features accepts later releases

What is Generally Available in our packages doesn't break within a major version, apart from a few[^POS-12519] [documented exceptions](../../../oss/versioning.md#what-stays-compatible). What isn't finished can change in the next minor version.[^POS-256224] So for each of our packages, the range depends on what you use of it:

[^POS-12519]: **POS-12519.** What is Generally Available in Prisma ORM's packages must stay compatible for extensions within a major version. *Scope:* Every extension, apart from the exceptions that the versioning policy lists. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)
[^POS-256224]: **POS-256224.** What isn't Generally Available may change in the next minor release. *Scope:* Every package, function, method, option or type of Prisma ORM that shows a lower level in its version or its name. The exception is what Prisma has promised to keep for its own extensions (POS-54583). *Explained in:* [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)

| You use | Range | An application on 8.6 |
| --- | --- | --- |
| a package that is Generally Available, and only what is finished in it | `^8.3.0` | keeps your extension as it is[^POS-48633] |
| a function below that level, such as `preview_search`, in a finished package | `~8.3.0`[^POS-25242] | needs a new version of your extension |
| a package below that level | `~8.3.0-ea.0`[^POS-25242] | needs a new version of your extension |

[^POS-48633]: **POS-48633.** An extension or a library integration that uses only what is Generally Available must accept all later releases of the same major version of Prisma ORM. *Scope:* Every extension and library integration that Prisma publishes, from the release on that has everything it needs. The exception is a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. For those of others, it is a recommendation, because their maintainers decide. *Explained in:* [Library integrations](connecting-another-library.md#the-applications-developers-change-the-librarys-models-and-tables), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md), [Prisma ORM's npm packages: Our extensions accept later releases of the same major version](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)
[^POS-25242]: **POS-25242.** An extension or a library integration that uses a package which isn't Generally Available must accept this package only within one minor version. *Scope:* Every extension and library integration that Prisma publishes, except a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. The range names the level, such as `~8.3.0-ea.0`, because `~8.3.0` accepts no version with such a suffix. For packages that are Generally Available, its range stays wide, because it may use an unfinished function of such a package only if the function is on a list that Prisma keeps. Within a major version, names are only added to this list, and those on it keep working. For those of others, all of this is a recommendation, except the list: if they use an unfinished function in a package that is Generally Available, the range for this package should be one such as `~8.3.0`, which still accepts 8.3.1. *Explained in:* [Library integrations](connecting-another-library.md#the-applications-developers-change-the-librarys-models-and-tables), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

The number is that of the first release with which your extension works. It goes up when you use something that a later release has brought.[^POS-327925] None of these ranges accepts the next major version, so for release 9.0, you publish a new version in any case[^POS-48633].

[^POS-327925]: **POS-327925.** The range in which an extension accepts a package of Prisma ORM should begin at the first release with which the extension works. *Scope:* Every published extension, for each of Prisma ORM's packages that it uses. The number goes up when the extension uses something that a later release has brought.

With the first range, an application can update Prisma ORM without waiting for you.[^POS-48633] With the others, you publish a new version for each release, but only the package with the unfinished part needs the narrow range. The third range names the level, because `~8.3.0` accepts no version with a suffix such as `-ea.0`[^POS-25242].

Release 8.0 has numbers of its own. It begins at `8.0.1`, so you write `^8.0.1` or `~8.0.1-ea.0`[^POS-671160] ([Versions and support](../../../oss/versioning.md#for-extension-authors)).

[^POS-671160]: **POS-671160.** Release 8.0 of Prisma ORM must begin at the version `8.0.1`, and no package may have the version `8.0.0`. *Scope:* Every published package of Prisma ORM. A range for this release is therefore written `^8.0.1` or `~8.0.1-ea.0`.

These ranges are our recommendation to you. For the extensions that Prisma publishes, they are binding, except in development builds,[^POS-48633] and with one easier rule. Our extensions may use an unfinished function of a finished package only if it is on a list that we keep,[^POS-54583] and then keep the wide range.[^POS-25242] We don't break what is on this list within the major version. We can promise this because both the function and the extension are ours ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).

[^POS-54583]: **POS-54583.** A name below Generally Available on which one of Prisma's own extensions or library integrations relies must be on a list, and stay there and keep working until the next major version, also if that extension or integration stops using it. *Scope:* Names in packages that are Generally Available. The list is `packages/9-public/kept-level-names.json`. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [What a published package contains: A package exports only what code outside it uses](../packages-and-layering/published-packages.md#a-package-exports-only-what-code-outside-it-uses), [What a published package contains: A deprecated name keeps working until the next major version](../packages-and-layering/published-packages.md#a-deprecated-name-keeps-working-until-the-next-major-version)

## An extension's version should show the release that it needs

We recommend the major and minor number of the first release with which your extension works. `prisma-orm-stats` 8.3.0 needs at least release 8.3. The last number is your own. If your extension isn't finished, use the same suffixes as we do: `-ea.0` for Early Access, `-preview.0` for Preview, and `-rc.0` for a Release Candidate[^POS-76716].

[^POS-76716]: **POS-76716.** The version of an extension should have the major and minor number of the first release of Prisma ORM with which it works, and Prisma's suffixes for what isn't finished, such as `-preview.0`. *Scope:* Every extension that somebody other than Prisma publishes. It is a recommendation.

This numbering has two costs for you. A new feature of yours that needs no newer release of ours comes as a patch, such as 8.3.1. And once your extension is Generally Available, you can break something only when Prisma ORM has a new major version.[^POS-21294] You can also choose another way of numbering[^POS-76716].

[^POS-21294]: **POS-21294.** An extension that is Generally Available must break something only in a new major version. *Scope:* Every extension. With the recommended numbers, its author has to wait for the next major version of Prisma ORM.

Whatever the number, your own users rely on you in the same way. An extension that is Generally Available breaks something only in a new major version,[^POS-21294] and offers another way before it removes something.[^POS-43034] If it has tables, it also ships with each migration the contract that the database satisfies after it[^POS-24668] ([Writing an extension](writing-an-extension.md#an-extension-with-tables-has-its-own-contract-and-migrations)).

[^POS-43034]: **POS-43034.** An extension must offer another way before it removes something. *Scope:* Every published extension, once it is Generally Available. Before that, it may change without this.
[^POS-24668]: **POS-24668.** An extension should ship, with each of its migrations, the contract that is satisfied after it. *Scope:* Every extension with migrations. Without it, a project that requires storing each contract in the database can't run the migrations that don't end at the newest contract. *Explained in:* [Writing an extension](writing-an-extension.md#an-extension-with-tables-has-its-own-contract-and-migrations)

## Begin a function's name with the name of your extension

A name such as `statsStddev`, which begins with that of the extension `stats`, is unlikely to be used by another extension or by a later release of ours.[^POS-91747] In most cases, you need no other rule on names. (This section and the next are about extensions for SQL databases.)

[^POS-91747]: **POS-91747.** An extension should put its own name in front of the names of its functions. *Scope:* Every extension except Prisma's own, whose functions have names such as `vectorNorm`. A name such as `cipherstashEq` is unlikely to be used by a later release or another extension, isn't among the names that are refused from the first day (POS-50626), and shows in a query where the function comes from. *Explained in:* [Writing an extension: A function's name should begin with the name of its extension](writing-an-extension.md#a-functions-name-should-begin-with-the-name-of-its-extension), [Writing an extension: An extension can add methods to each model](writing-an-extension.md#an-extension-can-add-methods-to-each-model)

Some names are refused from the beginning. For a query function, this happens when a command loads the config and when the client starts,[^POS-50626] and for an aggregate when the client starts[^POS-78653]:

[^POS-50626]: **POS-50626.** Prisma ORM must refuse a query function of an extension that has the name of one of its own functions in release 8.0, or a name that every object or promise in JavaScript has. *Scope:* Extensions for SQL databases. The names are those of the built-in functions, of the methods of a field, and of the functions and aggregates of all SQL targets in release 8.0, so `ilike` is refused on SQLite, too. The names of a SQL target that came later, or from somebody else, are refused only for the same type. The names in Prisma's own extensions, such as `cosineDistance`, aren't refused. An aggregate may have the name of one of the target's, such as `sum`, if it is for another type of input. The refusal comes when a command loads the config and when the client starts. *Explained in:* [Writing an extension](writing-an-extension.md#a-functions-name-should-begin-with-the-name-of-its-extension)
[^POS-78653]: **POS-78653.** Prisma ORM must refuse an aggregate of an extension that has the name of one of the ORM client's own methods in release 8.0, or a name that every object or promise in JavaScript has. *Scope:* Extensions for SQL databases. The refusal comes when the client starts.

- **For a query function:** the names that Prisma ORM's own functions and the methods of a field have in release 8.0, such as `eq`, `ilike` or `sum`. This includes the functions for all SQL databases, so `ilike` is refused on SQLite, too.[^POS-50626]
- **For an aggregate:** the names of the ORM client's own methods in release 8.0.[^POS-78653] An aggregate may have the name of one of ours, such as `sum`, if it is for another type.[^POS-37567]
- **For both:** names that every object or promise in JavaScript has, such as `then`. An aggregate and a query function with the same name are refused as well, for any types, even if one extension brings both[^POS-43473].

[^POS-37567]: **POS-37567.** An extension must not replace anything that Prisma ORM or another extension already has. *Scope:* Every extension, because adding a package could otherwise change what existing queries mean. An extension can add new names. It can also bring an existing aggregate or generator function for its own types, as the one for pgvector brings `avg` and `sum` for vectors. Two extensions may have a query function of the same name for different types. The name of a query function that a SQL target has in release 8.0 is refused for every type. A built-in function, or a method of a field or of the ORM client, that Prisma ORM has added after release 8.0 isn't protected in this way: if an extension uses its name, the extension's is called. *Explained in:* [Extensions](../extensions.md), [Extensions: An extension adds types and functions, and never replaces existing ones](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Writing an extension: An aggregate is described by its name, its input and its result](writing-an-extension.md#an-aggregate-is-described-by-its-name-its-input-and-its-result), [Writing an extension: A function's name should begin with the name of its extension](writing-an-extension.md#a-functions-name-should-begin-with-the-name-of-its-extension)
[^POS-43473]: **POS-43473.** If two extensions bring a function with the same name for the same type, Prisma ORM must refuse the combination and name both. *Scope:* Query functions and aggregates, when a command loads the config and when the client starts. The same applies to two functions for lists, and if one of the two has no `self`. An aggregate and a query function of the same name are refused for any types, even if one extension brings both. Two methods under `using` with the same name for the same model are refused when the client starts, and are a type error when called. *Explained in:* [Extensions: Queries call an extension's functions like built-in ones](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [Extensions: An extension adds types and functions, and never replaces existing ones](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Writing an extension](writing-an-extension.md#an-extension-can-add-methods-to-each-model)

These lists don't grow within the major version, because an update could otherwise break an extension that worked.[^POS-34457]

[^POS-34457]: **POS-34457.** The lists of names that Prisma ORM refuses for an extension must not grow within a major version. *Scope:* The lists of release 8.0, for query functions and for aggregates.

## If a later release uses the same name, queries normally call yours

If we add a function with a name that your extension has already, the queries that call yours normally go on calling it.[^POS-59886] There is one exception, in the last row, in which the application doesn't start,[^POS-40765] and one case in which the application itself changes a call,[^POS-41102] which is explained below. What happens depends on what we add:

[^POS-59886]: **POS-59886.** If a later release of Prisma ORM adds a function or a method with a name that an extension already uses, existing queries must still call the extension's. *Scope:* SQL databases: built-in functions, methods of a field and of the ORM client, and an aggregate of the target if the extension's is an ordinary function. The same applies to a function that the target or one of Prisma's own extensions adds for another type: a call through `fns` whose first argument is a plain value still calls the extension's. The exception are names of the target or of Prisma's own extensions where neither can give way, such as two functions for the same type: the client then refuses to start (POS-40765). *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Writing an extension](writing-an-extension.md#a-functions-name-should-begin-with-the-name-of-its-extension)
[^POS-40765]: **POS-40765.** If a later release adds a name to the target or to one of Prisma's own extensions where neither it nor the extension's can give way, the client must refuse to start until the extension has renamed its own. *Scope:* SQL databases: two functions for the same type, two functions for lists, or a function without `self`; two aggregates for the same type of input; an aggregate beside a function of this name, except an aggregate of the target beside a function of the extension; and two methods under `using` for the same model. A command that loads the config refuses it, too, except for the methods under `using`. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Writing an extension: A function's name should begin with the name of its extension](writing-an-extension.md#a-functions-name-should-begin-with-the-name-of-its-extension), [Writing an extension: An extension can add methods to each model](writing-an-extension.md#an-extension-can-add-methods-to-each-model)
[^POS-41102]: **POS-41102.** Which function a name means must not depend on which package an application had first, but on whether the name was Prisma's in release 8.0. *Scope:* Calls through `fns` whose first argument is a plain value, on SQL databases. So such a call can change without an error if an application adds an extension with the same name later. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)

| Prisma ORM adds | What happens |
| --- | --- |
| a built-in function, a method of a field, or a method of the ORM client | Yours is called. Ours can't be reached under this name in this application[^POS-59886] |
| an aggregate that the support for the database brings, while yours is a query function | The same |
| a query function that the support for the database, or one of our own extensions, brings for another type | Both work, and the type of the column decides.[^POS-79717] If a call through `fns` has a plain value as its first argument, yours is called |
| such a function for the same type as yours | The application doesn't start until you have renamed yours[^POS-40765] |

[^POS-79717]: **POS-79717.** Where several functions of extensions have the same name, the type of the first argument must decide which one is meant. *Scope:* Functions that extensions register for queries on SQL databases. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Plans, and new ways to write a query](../queries/plans.md#a-sql-querys-syntax-tree-contains-its-whole-meaning)

**The exception goes against your extension,** because whoever owns a type stays free to add to it.[^POS-600574] The clash shows when the application starts, or before that, when a command loads the config, and not as a silent change in what a query does[^POS-40765] ([ADR 342](../../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)). The exception applies wherever nothing tells yours and ours apart. Ours is here one that the support for the database, or one of our own extensions, brings:

[^POS-600574]: **POS-600574.** Whoever provides a type must stay free to add functions for it in a later release, even if an extension then has to rename its own function. *Scope:* Types of the target and of Prisma's own extensions, on SQL databases, only where neither name can give way (POS-40765). An extension that puts its own name in front of its functions avoids the clash (POS-91747).

- two functions for the same type, two functions for lists, or a function without `self`
- two aggregates for the same type of input
- an aggregate of yours, and a query function of ours with its name
- a query function of yours, and an aggregate that one of our own extensions adds
- two methods under `using` for the same model, which show only when the application starts[^POS-40765]

If release 8.5 brought an aggregate `stddev` for numbers, `statsStddev` wouldn't be touched. Had you called yours `stddev`, no application could start with both.

**Our own extensions count as a part of Prisma ORM here,** because we release them. So if pgvector's package gains a function that your extension already has for vectors, you have to rename yours.[^POS-40765] In the other direction, the names that our extensions have in release 8.0, such as `cosineDistance`, aren't refused for yours,[^POS-50626] if it is for another type. But beside our package, a call through `fns` with a plain value first is then refused as ambiguous, also one that the application has already, such as `fns.cosineDistance([1, 2, 3], …)`. Two extensions by other authors with the same name for different types have the same effect[^POS-19707].

[^POS-19707]: **POS-19707.** If several extensions have a function of the same name, and the first argument of a call through `fns` doesn't show which one is meant, the call must be refused as ambiguous. *Scope:* Query functions on SQL databases, if the first argument is a plain value, or has a type for which none of the functions is meant. The user can pass a column, or a parameter of a prepared statement that is declared with the type. The exception is a call for which only one of the functions remains when those are left out that a later release than 8.0 has added to the target or to one of Prisma's own extensions (POS-41102). *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)

**If an application adds your extension later, one kind of call can change without an error.** The rules above are about names that we add. Here, the application has changed something itself. Suppose that pgvector's package has gained a function `similarity` in 8.5, and an application calls it as `fns.similarity([1, 2, 3], …)`, with a plain value first. Then it adds your extension, which has a `similarity` for another type. The call now goes to yours. We accept this, because the call would otherwise have to be refused, also where your extension was there first.[^POS-41102] A call with a column as its first argument always stays as it was[^POS-398486].

[^POS-398486]: **POS-398486.** In a call through `fns`, the column should come first, so that the call always keeps its meaning. *Scope:* Query functions of extensions on SQL databases that take a column and a plain value. With a plain value first, the call can be refused as ambiguous, or change its meaning, once a second extension has a function of the same name. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)

## Prisma plans a set of tests for extensions, the conformance kit

The *conformance kit* is meant to be a set of tests that Prisma publishes, with which you can show that your extension describes its part of the contract correctly, and, if it has codecs, that a value comes back from the database as it was written[^POS-16982] ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md)). It is planned, so for now, you test your extension with your own tests.

[^POS-16982]: **POS-16982.** Prisma is meant to publish a set of tests, the conformance kit, with which authors can show that their package keeps to the design. *Scope:* Extensions, adapters and other packages. For extensions, it is meant to check that they describe their part of the contract correctly and always in the same form, and, if they have codecs, that a value survives the way to the database and back. *Explained in:* [Adding a database](../databases/adding-a-database.md#open-questions-the-smallest-first-target-the-tests-and-converting-errors), [Adding a family of databases](../databases/adding-a-family.md#open-questions-the-order-of-the-work-tests-queries-and-packages)

## The keyword `prisma-orm-extension` lets people find an extension

List this keyword in your `package.json`. Tools find packages for Prisma ORM by it, and not by their names.[^POS-89454] We run no registry[^POS-52187].

[^POS-89454]: **POS-89454.** Tools must find packages for Prisma ORM by the keyword `prisma-orm-extension`, which each package lists, and not by its name. *Scope:* Packages on npm that somebody other than Prisma publishes, and Prisma's own extensions, database packages and library integrations. A package that brings only a driver for a supported database isn't covered. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies), [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma)
[^POS-52187]: **POS-52187.** Prisma must run no registry of extensions. *Scope:* They are published on npm, or kept in a team's own repository. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma)

We also recommend the name `prisma-orm-<name>`, or `@scope/prisma-orm-<name>` if you have a scope on npm. If the scope already says what the package is, `@scope/prisma-orm` is enough.[^POS-41667] The name helps people to recognize the package, and doesn't say of which kind it is, because many do several things ([ADR 308](../../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).

[^POS-41667]: **POS-41667.** A package for Prisma ORM should be named `prisma-orm-<name>`, or `@scope/prisma-orm-<name>` by a publisher with an npm scope. *Scope:* Packages that somebody other than Prisma publishes, except one that provides only a driver for a database that Prisma ORM supports already. If the scope already says what the package is, `@scope/prisma-orm` is enough. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies)
