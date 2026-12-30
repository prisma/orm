---
type: Subject Page
title: "Writing an extension"
description: "For authors of extensions: what an extension consists of, what it has to provide for each kind of thing that it adds, such as types, indexes, functions, methods, generated values, operations and tables, and which rules its code, its names and its versions follow. For example: an extension describes a new kind of index, but writes no SQL for it. What an extension is for, and what it can't change, is explained on Extensions."
x-presents: [POS-87554]
x-belongs-to: /design/subjects/extensions.md
---

# Writing an extension

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

An extension describes to Prisma ORM what it adds, in an object that lists its types, functions, tables and so on. Prisma ORM reads this object, and calls the functions in it when it needs them. This page explains the object, then what an author provides for each kind of thing, and then the rules for the package as a whole. [Extensions](../extensions.md) explains what all of this is for.

## An extension exports one descriptor for the commands and one for the client

Such an object is called a *[descriptor](../../glossary.md#descriptor)*. An extension usually has two, because the commands and the application need different things from it.[^POS-31117] Each has an entry point of its own in the package:

- `/control` exports the one that the config names. Commands such as `contract emit` and `migration plan` use it.
- `/runtime` exports the one that the client gets. It is used while queries are built and run.

If contracts can also be written in TypeScript with the extension, a further entry point, `/pack`, has what they need, without any code for the client.[^POS-81858] The extension for Supabase has no `/control`, and the config names its `/pack`.

This is a complete extension. It adds the aggregate `stddev`, the standard deviation of a column of numbers:

```ts
import type { SqlControlExtensionDescriptor } from '@prisma/orm-family-sql/family/control';
import type { SqlAggregateDescriptor } from '@prisma/orm-family-sql/relational-core/aggregate-descriptor-registry';
import { CastExpr, FunctionCallExpr } from '@prisma/orm-family-sql/relational-core/ast';
import type { SqlRuntimeExtensionDescriptor } from '@prisma/orm-family-sql/runtime';

const standardDeviation: SqlAggregateDescriptor = {
  operation: 'stddev',
  input: { kind: 'trait', trait: 'numeric' },
  output: { kind: 'codec', codecId: 'pg/numeric@1' },
  nullable: true,
  lower: ({ expr }) =>
    CastExpr.as(FunctionCallExpr.of('stddev_samp', expr === undefined ? [] : [expr]), 'numeric'),
};

// for `extensions` in prisma.config.ts
export const engagementStatsControl: SqlControlExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'demo/engagement-stats',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  types: { aggregateDescriptors: [standardDeviation] },
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

// for `extensions` of the client
export const engagementStatsRuntime: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'demo/engagement-stats',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  types: { aggregateDescriptors: [standardDeviation] },
  codecs: () => [],
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};
```

Both descriptors contain the aggregate.[^POS-38120] From the first, `contract emit` takes the types, so TypeScript knows `stddev`. From the second, the client learns how to write it. `nullable` says that the result can be `null`: the database gives none for fewer than two rows. If only the first were there, TypeScript would offer a function that the client doesn't have.

A descriptor names the family and the target for which it is made. So it is a type error to use an extension for PostgreSQL with MySQL ([ADR 152](../../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).[^POS-46710]

## Adding a type takes a data type, codecs and a name such as `pgvector.Vector`

An extension registers these parts once, and everything in Prisma ORM works from them ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md), [Adding a type](../types-and-values/adding-a-type.md)):[^POS-44741]

- **The data type** says what the type is called in the database, which parameters it has, such as the length of a vector, and which values it can hold. It also says from which other types a value may be converted to it.
- **One codec or more** convert its values between the database and the application. There can be several, if applications want the values in different forms. A codec also declares *traits*, which say what can be done with the values, such as comparing or sorting them. The built-in functions go by these.[^POS-39212]
- **The name for models,** such as `pgvector.Vector`, with its arguments. It works in a Prisma schema and in TypeScript. An extension can also offer an *alias*: a short name for a type with fixed arguments, which can include a function that generates the value ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes,%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-48120]
- **A tag,** if values of the type can be written in a Prisma schema and have a form of their own.

If the built-in comparison would be wrong for the type, its codec leaves out the trait `equality`.[^POS-73524] The type then has neither `eq` nor `neq` ([what a trait does](../types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)), and the extension offers a function under another name, with its own name in front ([ADR 214](../../../architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md)).[^POS-91819]

## An index type has a name and a check for its options, and Prisma ORM writes the SQL

The name has to be that of an *access method*, which is PostgreSQL's word for how an index is built and searched, such as `hnsw`.[^POS-36417] Only the support for the database itself can add a kind of index that is called otherwise.[^POS-36417] The check for the options can be written with any library that supports *Standard Schema*, a common interface of such libraries.[^POS-74671] It should also refuse options that it doesn't know, because an unknown one is most likely a typing error.[^POS-80685]

An extension can't bring a function that writes the SQL.[^POS-87554] The options are plain values, and Prisma ORM can write them safely by itself. If each extension put its own text together, a mistake in one could let a value be read as SQL ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

## A new kind of database object consists of a class, a factory function and a block for the Prisma schema

An example is a materialized view, which Prisma ORM doesn't have. All three parts carry the same identifier, by which Prisma ORM connects them ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)):[^POS-51025]

- **The class** represents such an object in the contract while Prisma ORM works with it.
- **The function** creates the object from what the author of the model has written.
- **The description of the block** says how the object is written in a Prisma schema. Without it, the object can be written only in TypeScript.[^POS-51025] A block without the function is refused when the extension is loaded.[^POS-79936]

The description says which values the block takes, and Prisma ORM's own parser reads the block.[^POS-87871][^POS-53174] An extension also brings checks for such objects as they stand in the contract, and for the arguments of its types.[^POS-12864] They have to refuse a key that they don't define ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version,%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)). If the permitted values would depend on one another, the extension uses several keywords instead of rules.[^POS-60260] PostgreSQL's support, for example, has `policy_select` and `policy_update`, and not one `policy` with an operation ([ADR 126](../../../architecture%20docs/adrs/ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)).

An extension can declare attributes for its own block.[^POS-64273] It can't add attributes for models or fields, such as `@@rls`: those for fields come from the family, and those for models from the family and the target ([ADR 249](../../../architecture%20docs/adrs/ADR%20249%20-%20Central%20attribute-spec%20registry.md)).[^POS-64273]

## A query function is written in TypeScript and returns a plan node with its SQL template

The signature of the function is what the user sees, with all that TypeScript can express, such as optional arguments.[^POS-33972] Its body returns a node of the query's plan, with the type of the result and a template for the SQL.[^POS-89003] There is no second description of the arguments beside it, so the two can't differ ([ADR 206](../../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)).[^POS-33972]

A hint called `self` says on which fields the function appears: on those with a certain codec, on all whose codec has a certain trait, or on lists.[^POS-49378] Without it, the function can be called only through `fns`, the object that has all functions in the query builder and in the callbacks of the ORM client.[^POS-49378]

An aggregate is described by its name, by the type of its input, by the codec of its result, and by whether the result can be `null`.[^POS-84943] If it can't, the description also needs the value for an empty result, such as zero for a count.[^POS-87586] The codec and `null` are stated and never guessed, because the database often returns another type than that of the column.[^POS-84943] If it isn't one of the common aggregates, the extension adds a function that builds the expression, as `stddev` does above. Such an aggregate can be used only in what a query returns, and not to filter or sort in the database ([ADR 347](../../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-72004]

## An extension can give each model ORM client methods that fit its fields

The extension gives the ORM client for SQL databases a function. The client calls it with each model, and gets back the methods that stand under `using` for this model ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).[^POS-51602] In this way, the package for pgvector makes a method such as `embedding_nearest` for each field that contains a vector. When the application calls the method, it gets the query so far, and returns it with a filter, an order, or both.[^POS-90512] So other calls can stand before and after it.

- **The methods are declared to TypeScript as well,** with their arguments, and with whether they always filter. This matters for deletions: `deleteAll()` needs a filter, and a method that filters only sometimes must not declare one.[^POS-28016]
- **The extension chooses the names.** Prisma's own extensions use the name of the field or the index, so that a reader can predict them.[^POS-46029] If two extensions give a model a method of the same name, this is an error.[^POS-43473]
- **The function goes only by what the extension itself has brought into the contract,** or by what every contract for this database has.[^POS-12041] The types are known in the whole program as soon as one file imports the extension. If it made a method for every `jsonb` column, for example, TypeScript would also show it on clients that don't have the extension.

## A function such as `slugid()` works only for the codecs that the extension names

In `@onCreate(slugid())`, for example, the client generates the value of a field when it creates a record and the application gives none. `slugid` is the name for the models. The code behind it, which makes the value, is called a *generator* ([Generated values](../types-and-values/generated-values.md)). The extension says for which codecs the function can be used, and which generator it has for each.[^POS-54379] So `now()` can give a date in one form for one column, and in another form for the next.

One package declares the function with its arguments, and any package can add its own codecs.[^POS-98000] So an extension with a new type for dates can make `now()` work for it. If two packages do this for the same function and the same codec, this is an error ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes,%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-94861]

## A migration operation brings its own checks for before and after it runs

An extension brings an operation of its own if the ordinary ones can't express a change.[^POS-39643] The operation also says whether it can be run again.[^POS-62332] All names in it, such as that of an index, follow from its arguments, so it is the same on every machine ([ADR 116](../../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).[^POS-76107]

For work on each column of a type, the codec has the function `onFieldEvent` ([ADR 213](../../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)). It is called when a column with this codec is added, dropped or altered, but not if only the codec changes.[^POS-77863] It gets the old and the new column with their tables. The decision record has an example in full.

- **It can't wait for anything.** So it can't look into the database.[^POS-36897]
- **Its operations belong to the application's migration.** They come after those that change the structure, so a new column exists when they run.[^POS-93208] The extension's own migrations have run before, so its tables exist, too ([Contract spaces](../migrations/contract-spaces.md#extensions-come-first)).
- **Each has an id,** and the *signature* in the database records it.[^POS-41761] So Prisma ORM can tell whether this work was done there.
- **`db init` and `db update` call it, too,** and run its operations directly.[^POS-49963]

## An extension with tables has its own contract and migrations

It has a config, models from which `contract emit` writes its contract, and migrations that `migration plan` writes, or the author by hand if the contract describes nothing that can be planned ([ADR 212](../../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). Its descriptor then contains the contract, all migrations, and the statement of which contract is the newest.[^POS-24936] Prisma ORM checks that they fit together, and refuses the extension if they don't.[^POS-42772] The contract has to be the emitted `contract.json`, and not one that was built in memory, because only the file says in which version of the format it is written ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version,%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).[^POS-17366]

With each migration, the extension should also ship the contract that is satisfied after it.[^POS-24668] The application's repository keeps these contracts, so the database can store the contract of each migration that has run. Without them, a project that requires this storage can't run the migrations that don't end at the newest contract ([ADR 344](../../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)).

Objects that a contract can't describe, such as functions of the database, are created by a migration. Such a migration has an id for what it provides, a *data invariant*, because the contract doesn't show it.[^POS-54113]

What the application has to decide doesn't belong in the extension's contract.[^POS-96594] Above all, this is an addition to the server such as pgvector, which the application declares itself ([ADR 312](../../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity,%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)).

## An extension's advisor suggests improvements to the project

An *advisor* looks at the state of the project, such as its migrations, and suggests improvements, here for what the extension adds.[^POS-76787] It blocks nothing unless the team has chosen that ([ADR 101](../../../architecture%20docs/adrs/ADR%20101%20-%20Advisors%20Framework.md), [ADR 112](../../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).[^POS-90066]

## Importing and registering an extension has no side effects

An import only defines things.[^POS-87489] (TypeScript does learn from it which methods the extension has under `using`.) The network and the file system are also forbidden while the parts of an extension are registered with the client.[^POS-68969] And the same input always has to give the same result.[^POS-97492] Otherwise the same models could give two contracts, and the same query two statements ([ADR 112](../../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).

An extension must also cost little. Emitting a contract may take longer for a larger schema, but not because an extension has much code.[^POS-44187] Writing the SQL takes time in proportion to the size of the query.[^POS-52355] And the codecs stay within the small overhead that the [runtime](../runtime-and-middleware.md) allows itself for each query.[^POS-50895]

An extension can't rely on being run by a hosted service. Such a service works from `contract.json`, and runs the code of an extension only if it has expressly decided to.[^POS-66730] Nor is it meant to allow arbitrary access to the network, or the cloning of repositories ([ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)).[^POS-89460]

The package contains ES modules, and depends on no CommonJS.[^POS-79720]

## An extension lists Prisma ORM's packages as peer dependencies

It builds on those that it needs of `@prisma/orm-framework`, `@prisma/orm-toolchain`, and the packages of its family and target. It never uses one named `@internal/…`, which aren't published.[^POS-35551] It also doesn't name a package that applications import for their database, such as `@prisma/orm-postgres`.[^POS-93595] Others can publish such a package, too, and an extension should work with each. Only the one for Supabase names it, because it extends the client of that package. The extension lists the packages that it uses as *peer dependencies*: the package manager then doesn't install a copy for the extension, but uses that of the application.[^POS-31174]

With two copies, a value that one has created isn't accepted by the other. Prisma ORM would refuse the extension's own types, with a message that doesn't show the cause ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

The extension says which versions it accepts. If it uses only what is Generally Available, it accepts all later releases of the same major version.[^POS-48633] So an application can update Prisma ORM and keep the extension as it is. If it uses something that isn't finished, it accepts only the release for which it was made, because the next one may change it.[^POS-25242] Only Prisma's own extensions may use some unfinished functions without this limit, because we keep these for the whole major version ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).[^POS-25242]

For the extension's own version, we recommend the major and minor number of the first release of Prisma ORM with which it works, and the same suffixes as ours for what isn't finished, such as `-preview.0`.[^POS-76716] Once the extension is Generally Available, it breaks something only in a new major version.[^POS-21294] With these numbers, its author has to wait for the next major version of Prisma ORM to do so.

## Prisma ORM never silently replaces an extension's function with its own

The names that Prisma ORM's functions have in release 8.0 are refused for an extension, and so are names that every object or promise in JavaScript has, such as `then`.[^POS-50626] An aggregate also can't have the name of one of the ORM client's own methods.[^POS-78653] The names in Prisma's own extensions, such as `cosineDistance`, aren't refused.[^POS-50626] These lists don't grow within the major version, because an update could otherwise break an extension that worked ([ADR 342](../../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)).[^POS-34457]

If a later release adds a built-in function or a method of the client with a name that an extension already uses, existing queries still call the extension's.[^POS-59886] The same applies if the support for the database adds an aggregate, and the extension's is an ordinary function. The user can't reach the new one in this application, but nothing that they have written changes its meaning.[^POS-59886]

In four cases, neither can give way. The client then refuses to start until the extension has renamed its own:[^POS-40765]

- The support for the database, or one of Prisma's own extensions, adds a function for the same type as the extension's. The same applies to two functions for lists, and to a function without `self`.
- The extension's is an aggregate, such as `stddev`, and the support for the database, or one of Prisma's own extensions, adds an aggregate for the same type of input, or a function of this name.
- One of Prisma's own extensions adds an aggregate, and the extension's is a function.
- Both are methods under `using` for the same model.

An extension avoids this by putting its own name in front of its functions, as in `cipherstashEq`.[^POS-91747]

Prisma ORM's rule doesn't see which package an application had first.[^POS-41102] If a release has added a function to pgvector's package, for example, and the application only then adds an extension with the same name for another type, a call through `fns` changes if its first argument is a plain value: it now calls the function of the added extension, without an error. A call with a field as its first argument stays as it was.

## Community packages should be named `prisma-orm-<name>` and list the keyword `prisma-orm-extension`

This is for packages that somebody other than Prisma publishes. A publisher with an npm scope uses `@scope/prisma-orm-<name>`, or only `@scope/prisma-orm` if the scope already says what the package is.[^POS-41667] The name is a recommendation, and helps people to recognize the package. It doesn't say which kind of package it is, because many do several things. Tools go by the keyword `prisma-orm-extension`, which each package lists ([ADR 308](../../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).[^POS-89454]

The *conformance kit* is meant to be a set of tests that Prisma publishes, so that authors can show that their package keeps to the design.[^POS-16982] For extensions, it is meant to check that they describe their part of the contract correctly and always in the same form, and, if they have codecs, that a value survives the way to the database and back. The author of an extension may then state one of three levels, L0, L1 or L2.[^POS-67317] The level depends on which of Prisma ORM's interfaces for extensions the package implements ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md), [ADR 112](../../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).
