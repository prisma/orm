---
type: Subject Page
title: "Extensions"
description: "What an extension can add to Prisma ORM: types in the contract, functions in queries, operations and tables in migrations, and conversion of values in the running application. Also how an application adds one, what an extension can't replace, and how packages for Supabase and for libraries such as Better Auth work. For example: a function of an extension is used like a built-in one, but can't replace one. How an extension's tables are kept apart belongs to \"Contract spaces\", and how somebody writes the support for another database to \"Databases\"."
x-presents: [POS-47442, POS-37567]
x-belongs-to: /design/overview.md
---

# Extensions

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

An extension adds to Prisma ORM what only some applications need, such as vector search or support for Supabase.[^POS-18797] Most are installed as npm packages, and one package can contain several. The core of Prisma ORM contains nothing of it, so the core stays small, and an application carries only the extensions that it uses ([ADR 112](../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).[^POS-77132]

[^POS-18797]: **POS-18797.** What only some applications need must come from an extension, and not from the core of Prisma ORM. *Applies to:* Every feature that can be built as an extension, such as vector search or support for Supabase.
[^POS-77132]: **POS-77132.** The core of Prisma ORM must contain nothing that belongs to an extension, so that an application carries only the extensions that it uses. *Applies to:* Every extension.

An extension only adds. It can't replace what Prisma ORM or another extension already has, so an application can use several together.[^POS-37567] It can bring:

[^POS-37567]: **POS-37567.** An extension must not replace anything that Prisma ORM or another extension already has. *Applies to:* Every extension, because adding a package could otherwise change what existing queries mean. An extension can add new names. It can also bring an existing aggregate or generator function for its own types, as the one for pgvector brings `avg` and `sum` for vectors. Two extensions may have a query function of the same name for different types. The name of a query function that a SQL target has in release 8.0 is refused for every type. A built-in function, or a method of a field or of the ORM client, that Prisma ORM has added after release 8.0 isn't protected in this way: if an extension uses its name, the extension's is called.

- types, kinds of indexes and other database objects for the *contract*, the file that describes the data that the application needs
- functions for queries, and methods for the ORM client
- operations for migrations, and tables of its own
- *codecs*, which convert values between the database and the application, and *middleware*, which observes and changes queries

In a wider sense, the support for each database, the query builders and the ORM client are extensions, too, because they are built on the same public interfaces.[^POS-36793] This page means only what an application adds beyond them. [Databases](databases.md) explains how somebody writes the support for another database, and [Plans, and new ways to write a query](queries/plans.md) how a package adds a query interface. A *library integration* is a related kind of package, and has [a section of its own](#a-library-integration-connects-a-library-such-as-better-auth-to-the-applications-client).

[^POS-36793]: **POS-36793.** The support for each database, the query builders and the ORM client must be built on the same public interfaces that anybody can use for an extension. *Applies to:* Prisma's own packages.

The example is the application from [Queries](queries.md), on PostgreSQL. Its users write posts, and the team wants to show five similar posts beside each post. For this, a language model computes an *embedding* from the text of each post: a list of 1,536 numbers. The more similar two posts are, the smaller is the distance between their embeddings. PostgreSQL can search by this distance only with *pgvector*, an addition to the database server. The package `@prisma/orm-extension-pgvector` is the Prisma ORM extension that lets the application use pgvector in its models and queries.

## A team adds an extension by naming it in the config and in the client

The config, `prisma.config.ts`, is for commands such as `contract emit`, which writes the contract from the team's models. The client runs the application's queries. Both have a list `extensions`:[^POS-14178]

[^POS-14178]: **POS-14178.** A team has to name an extension both in the config, for the commands, and in the client, for the queries. *Applies to:* Most extensions, such as the one for pgvector. Middleware is named only in the client's list `middleware`. The extension for Supabase is named in the config, and in the application its own function `supabase()` creates the client. A contract in TypeScript names the extension, too.

```ts
// prisma.config.ts
import pgvector from '@prisma/orm-extension-pgvector/control';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [pgvector],
  }),
});
```

```ts
// src/prisma/db.ts
import pgvector from '@prisma/orm-extension-pgvector/runtime';

export const db = postgres({ contract, url, extensions: [pgvector] });
```

The two files import different parts of the package, so the application doesn't load code that only the commands use.[^POS-35616] A contract that is written in TypeScript names the extension as well.

[^POS-35616]: **POS-35616.** An application must not load the code of an extension's package that only the commands use. *Applies to:* Every extension that is a package of its own, through separate entry points. An extension that a team keeps in the application's code can have both descriptors in one file.

This is the normal way, and two kinds of extensions differ from it:

| Extension | In the config | In the application |
| --- | --- | --- |
| Most, such as the one for pgvector | in the list `extensions` | in the client's list `extensions` |
| Middleware, such as Prisma ORM's cache | not named | in the client's list `middleware` |
| The one for Supabase | in the list `extensions` | its own function `supabase()` creates the client, instead of `postgres()` |

In each case, the code of the project names the extension.[^POS-74716] Installing or importing the package doesn't add it, and Prisma ORM doesn't search for packages.[^POS-53372] A Prisma schema can use what an extension adds, but can't add an extension.[^POS-16721] So whoever reads the config and the client sees which extensions are in use ([ADR 104](../../architecture%20docs/adrs/ADR%20104%20-%20PSL%20extension%20namespacing%20&%20syntax.md), [ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)). If the config lacks one that the models use, `contract emit` names it and says what to do.[^POS-38610]

[^POS-74716]: **POS-74716.** The code of the project must name each extension that it uses: installing or importing the package doesn't add it. *Applies to:* Every extension. An import of the package can still make TypeScript know its methods under `using`.
[^POS-53372]: **POS-53372.** Prisma ORM must not search for packages of extensions. *Applies to:* Every command and every client.
[^POS-16721]: **POS-16721.** The team must add an extension of Prisma ORM in `prisma.config.ts`, and not in the Prisma schema. *Applies to:* Every extension of Prisma ORM except middleware, which is named only in the client's list `middleware`. The client needs most extensions in its own list, too. `extension postgis {}` in a Prisma schema declares an extension of PostgreSQL. *Why:* [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar)
[^POS-38610]: **POS-38610.** If the models name a type or a model of an extension that the config doesn't name, `contract emit` must fail, name the extension and say what to do. *Applies to:* Names with the extension in front, such as `pgvector.Vector(1536)` or `supabase:auth.AuthUser`. A kind of index has no such prefix, and is refused as unknown. A PostgreSQL extension that a Prisma 7 schema lists needs no extension of Prisma ORM, unless a column is to have its type.

## The contract can contain column types and index types from an extension

The team adds a field for the embedding to the model `Post`. The first line is about PostgreSQL, and is explained below:

```prisma
extension vector {}

model Post {
  // … the fields from before
  embedding pgvector.Vector(1536)?

  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "post_embedding")
  @@map("posts")
}
```

Two things here come from the package: the type `pgvector.Vector`, and `hnsw`, a kind of index that speeds up the search. `vector_cosine_ops` is pgvector's own word, and prepares the index for the cosine distance, by which the application will search. The package says how the type and the index are called, and which arguments they take, and Prisma ORM checks the models against this.[^POS-53174][^POS-92113] So `contract emit` already reports a misspelled option of the index, and not only the database ([ADR 210](../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).[^POS-52371] An extension can also add other kinds of database objects, such as views, with a block of its own in the Prisma schema ([The Prisma Schema Language](data-contract/prisma-schema-language.md), [ADR 225](../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).[^POS-98158]

[^POS-53174]: **POS-53174.** A target or an extension must describe as data what it adds to the Prisma Schema Language. *Applies to:* Every block, attribute and type that it adds: how it is called, and which values it takes. The description can also demand that a block and an attribute go together. For a block or an attribute, it also brings a function that makes entries of the contract from it. *Why:* [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Writing an extension](extensions/writing-an-extension.md#a-new-kind-of-database-object-consists-of-a-class-a-factory-function-and-a-block-for-the-prisma-schema)
[^POS-92113]: **POS-92113.** Prisma ORM must check what an extension has brought into the contract against the description that the extension gives. *Applies to:* The arguments of types and blocks, and the options of index types. A name that nothing in the config brings, and a reference to an entry that isn't there, are refused. The functions of an extension that turn a block into an entry of the contract can also refuse what can't be valid. *Why:* [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database)
[^POS-52371]: **POS-52371.** `contract emit` must already report an option of an index that the extension doesn't know. *Applies to:* Every kind of index that an extension adds, if the check that it brings for the options refuses unknown ones.
[^POS-98158]: **POS-98158.** An extension may add new kinds of database objects to the contract, with a block of its own in the Prisma schema. *Applies to:* Every extension for a SQL database, for example for materialized views.

In `contract.json`, all this stands as data, without any code of the package.[^POS-50681] So a tool can read and compare contracts without having the package. `contract emit` and `migration plan` need it, and so does an application that runs queries with what the extension adds.[^POS-66304] Running migrations and verifying a database [don't](migrations/contract-spaces.md#a-deploy-needs-only-the-repository).[^POS-37017] With the same version of the package, the same models always give the same contract, because an extension may not use the network, the file system or the database while a contract is emitted.[^POS-29234]

[^POS-50681]: **POS-50681.** What an extension adds to a contract must stand in `contract.json` as data, without any code of the package, so that a tool can read and compare contracts without the package. *Applies to:* Every extension.
[^POS-66304]: **POS-66304.** `contract emit` and `migration plan` need the package of each extension, and so does the application that runs queries with what the extension adds. *Applies to:* Every extension that the contract uses. Running planned migrations with `db migrate` and verifying a database with `db verify` don't need it.
[^POS-37017]: **POS-37017.** Running and verifying the migrations of an extension must work from the files in the repository of the user, without the package of the extension. *Applies to:* Every extension with a contract space, in CI and in production. *Why:* [Contract spaces](migrations/contract-spaces.md), [Contract spaces: A deploy needs only the repository](migrations/contract-spaces.md#a-deploy-needs-only-the-repository)
[^POS-29234]: **POS-29234.** While a contract is emitted, an extension must not use the network, the file system or the database, so that the same models always give the same contract. *Applies to:* Every extension, with the same version of its package.

In `extension vector {}`, the word has another meaning than elsewhere on this page. PostgreSQL calls additions to the server extensions, too, and knows pgvector by the name `vector`. The line says that the application's database must have it.[^POS-42494] The team has to write this itself, and Prisma ORM refuses a package that declares it.[^POS-89367] If the line is missing, `contract emit` doesn't report it: on a database without pgvector, the migration fails and is rolled back.[^POS-13682] A database can have pgvector only once, and in which schema it belongs is a decision of the project, which the package can't know ([ADR 312](../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity,%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)).

[^POS-42494]: **POS-42494.** The author must declare in the contract each PostgreSQL extension that the database must have, such as `extension postgis {}`. *Applies to:* PostgreSQL. A Prisma extension that brings types for it is added to the config, and doesn't declare it. *Why:* [Data contract](data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract)
[^POS-89367]: **POS-89367.** Prisma ORM must refuse a package whose contract declares a PostgreSQL extension, because only the application may declare one. *Applies to:* Every extension of Prisma ORM for PostgreSQL. A database can have the PostgreSQL extension only once, and in which schema it belongs is a decision of the project.
[^POS-13682]: **POS-13682.** Prisma ORM must not check whether the contract declares the PostgreSQL extension that the types of a package need. *Applies to:* PostgreSQL, for example a field of the type `pgvector.Vector` without `extension vector {}`. On a database without the PostgreSQL extension, the first migration that needs the type fails and is rolled back.

## `migration plan` writes the migration for an extension's types and indexes

`migration plan` compares the old contract with the new one, and writes a migration with three operations: enable pgvector in the database, add the column, and create the index. They stand in the migration as finished SQL, which the team reviews ([Migrations](migrations.md)).[^POS-85582] All three are ordinary operations for PostgreSQL.

[^POS-85582]: **POS-85582.** The changes for the types and indexes of an extension must stand in the application's migration as finished SQL, which the team reviews. *Applies to:* Migrations on SQL databases that `migration plan` writes.

An extension can also bring operations of its own, for what the ordinary ones can't express.[^POS-28812] They follow the same rules as all others, with the same exceptions: they have checks for before and after, and stand in the migration as finished statements.[^POS-28812] Any migration can contain them, also those of the application ([ADR 116](../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).

[^POS-28812]: **POS-28812.** A migration may contain operations that an extension brings, under the same rules as all others. *Applies to:* Every migration, the application's included, and every extension. The operations have a class and are written to `ops.json`. They have checks before and after, with the same exceptions as other operations: where the effect can't be checked reliably, the check afterwards can be weaker or missing, and a change of data whose author leaves out the query `check` has no checks at all. *Why:* [Writing an extension](extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs), [Contract spaces](migrations/contract-spaces.md#an-extension-is-changed-only-by-its-own-migrations)


Some extensions have work to do for each single column of their type. Suppose that an extension for encrypted values keeps a list of the columns that can be searched, in a table in the database. When the application gets such a column, somebody has to insert a row into this list. The extension can't do that in a migration of its own, because it doesn't know the application's models. So on PostgreSQL and SQLite, Prisma ORM calls a function of the extension while it plans a migration, whenever a column of its type is added, dropped or altered.[^POS-77863] The function returns the operations, and these become part of the application's migration, where the team reviews them.[^POS-49963] The function can't look into the database ([ADR 213](../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)).[^POS-36897]

[^POS-77863]: **POS-77863.** Prisma ORM must call a function of an extension while it plans a migration whenever a column of the extension's type is added, dropped or altered. *Applies to:* PostgreSQL and SQLite, for codecs that have the function `onFieldEvent`, in the application's contract. It isn't called if only the codec of a column changes. *Why:* [Writing an extension](extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs), [Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)
[^POS-49963]: **POS-49963.** The operations that an extension returns for a column of its type must become part of the application's migration. *Applies to:* Codecs with the function `onFieldEvent`. *Why:* [Writing an extension](extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs), [Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)
[^POS-36897]: **POS-36897.** The function of an extension that Prisma ORM calls for each column of its type must not wait for anything, so it can't look into the database. *Applies to:* The function `onFieldEvent` of a codec. *Why:* [Writing an extension](extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs), [Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)

An extension can even offer a service that tries out a migration before the deploy. Prisma ORM hands the migration to it and shows the result ([ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).[^POS-26841]

[^POS-26841]: **POS-26841.** A preflight service, which evaluates before a deploy whether a migration would fail, must come from a target, an extension or another general way to extend Prisma ORM, as an optional capability through which Prisma ORM hands it the migration and shows its result. *Applies to:* Every preflight service, also the one of the Prisma platform, which gets no more access than any other extension. Prisma ORM has none itself. *Why:* [ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)


## An extension can add query functions such as `cosineDistance`, and methods of the ORM client

Once the extension is added, each field of the type `pgvector.Vector` has functions such as `cosineDistance`, which computes the distance between two embeddings.[^POS-47442][^POS-68402] In the ORM client, it is a method of the field: the filter `(other) => other.embedding.cosineDistance(embedding).lt(0.5)` finds the posts within a certain distance. In the query builder, it is called as `fns.cosineDistance(…)`, like the built-in functions there. TypeScript checks the arguments and knows the type of the result.[^POS-47442]

[^POS-47442]: **POS-47442.** A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types. *Applies to:* Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`. *Why:* [Queries](queries.md#an-extension-can-add-functions-and-even-a-new-way-to-write-queries), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return)
[^POS-68402]: **POS-68402.** A function of an extension must exist in queries only if the team has added the extension to the client. *Applies to:* Every function that an extension brings for queries on SQL databases. Installing the package isn't enough. *Why:* [Queries](queries.md#an-extension-can-add-functions-and-even-a-new-way-to-write-queries)

The author of an extension writes such a function in TypeScript, and says for which type it is meant. When a query calls it, it computes nothing. It adds a node to the query's *plan*, the value that describes the statement, and says how this node is written in SQL.[^POS-89003] So the plan shows that the function is used, and middleware can see this without parsing SQL ([ADR 113](../../architecture%20docs/adrs/ADR%20113%20-%20Extension%20function%20&%20operator%20registry.md), [ADR 206](../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)).[^POS-98287] An extension can add aggregates in a similar way, for example a median ([ADR 347](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-14722]

[^POS-89003]: **POS-89003.** A query function of an extension must compute nothing when it is called, but add a node to the query's plan and say how this node is written in SQL. *Applies to:* Every query function that an extension brings for SQL databases. *Why:* [Writing an extension](extensions/writing-an-extension.md#a-query-function-is-written-in-typescript-and-returns-a-plan-node-with-its-sql-template)
[^POS-98287]: **POS-98287.** The plan must record which function of an extension is called with what, so that middleware sees it without reading SQL. *Applies to:* Every function that an extension brings for queries on SQL databases. It is a node of the syntax tree. *Why:* [Queries](queries.md#an-extension-can-add-functions-and-even-a-new-way-to-write-queries), [Plans, and new ways to write a query](queries/plans.md#the-syntax-tree-is-the-only-place-that-says-what-a-sql-query-means)
[^POS-14722]: **POS-14722.** An extension may add an aggregate, and the query builder and the ORM client must then both have it. *Applies to:* SQL databases, for example a median. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return)

An extension can also add whole methods to the ORM client, and work them out from each model.[^POS-51602] `Post` has a field `embedding` of the type `pgvector.Vector`, so the package offers a method `embedding_nearest` for posts. With it, the team finds the similar posts. `embedding` is the one of the present post:

[^POS-51602]: **POS-51602.** The methods that a package works out from each model for the ORM client must stand under `using`. *Applies to:* Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`. *Why:* [Writing an extension](extensions/writing-an-extension.md#an-extension-can-give-each-model-orm-client-methods-that-fit-its-fields), [The ORM client](queries/orm-client.md#a-filter-that-several-queries-need-is-written-once-as-a-function)


```ts
const similar = await db.orm.public.Post
  .where((other) => other.id.neq(post.id))
  .using.embedding_nearest(embedding)
  .limit(5)
  .all();
```

The method sorts by the cosine distance, so the nearest posts come first. Posts without an embedding come last, or are left out if PostgreSQL uses the index. Such methods stand under `using`, where their names can't collide with the client's own methods or with those that the team has written in a collection class ([ADR 272](../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).[^POS-51602]

## An extension's codecs convert values, and its middleware sees every query

An extension that adds a type also brings a codec for it.[^POS-69424] The application works with an embedding as a list of numbers, and the codec turns it into the form that pgvector reads, and back. In TypeScript, a value from this column has the type `Vector<1536>`. So it can't be mixed up with a vector of another length, or with a value of another extension.[^POS-64305] The codec checks the length of a plain list of numbers ([ADR 114](../../architecture%20docs/adrs/ADR%20114%20-%20Extension%20codecs%20&%20branded%20types.md), [Types and values](types-and-values.md)). An extension can also bring functions that generate a value in the client, such as an id for a new record ([ADR 275](../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes,%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-44014]

[^POS-69424]: **POS-69424.** An extension that adds a type to the contract must also bring a codec for it. *Applies to:* Every type that an extension adds, unless a codec of the target already converts its values.
[^POS-64305]: **POS-64305.** An extension may give the values of its type a TypeScript type of their own, so that they can't be mixed up with others. *Applies to:* Every extension, such as `Vector<1536>` of the one for pgvector. *Why:* [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions-and-not-from-the-core)
[^POS-44014]: **POS-44014.** An extension may bring functions that generate a value in the client. *Applies to:* Every extension, for example for the id of a new record. *Why:* [Generated values](types-and-values/generated-values.md#oncreate-and-onupdate-name-the-function-that-generates-a-value)

Middleware is code that the runtime calls for each query. It can log the query, change it, or answer it itself. It runs in the order in which the team lists it ([Runtime and middleware](runtime-and-middleware.md)):[^POS-41868]

[^POS-41868]: **POS-41868.** The hooks of several middleware must run in the order in which the application lists the middleware. *Applies to:* Every hook, on every database. *Why:* [Runtime and middleware](runtime-and-middleware.md#an-application-adds-middleware-for-what-the-runtime-doesnt-do-itself-such-as-logging-and-caching), [Writing a middleware](runtime-and-middleware/writing-middleware.md#the-hooks-run-in-the-order-in-which-the-application-lists-the-middleware)

```ts
import { createCacheMiddleware } from '@prisma/orm-extension-middleware-cache';

export const db = postgres({
  contract,
  url,
  extensions: [pgvector],
  middleware: [createCacheMiddleware()],
});
```

Prisma 8 will never have the method `$extends`, with which Prisma 7 let applications extend the client.[^POS-35262] Packages and middleware do what it was for, and an application can write query methods of its own in a collection class ([ADR 289](../../architecture%20docs/adrs/ADR%20289%20-%20Prisma%208%20has%20no%20$extends%20client%20extensions.md)).

[^POS-35262]: **POS-35262.** Prisma 8 must have no `$extends`: behavior is added by middleware, and methods by packages and by an application's own collection classes. *Applies to:* Every client. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#prisma-8-never-gets-on-and-extends-from-prisma-7-because-middleware-and-packages-cover-them)

## An extension's tables have their own contract, and the application's models can refer to them

An extension that needs tables in the database brings a contract of its own that describes them, and the migrations that create them.[^POS-68219] For example, an extension `audit` can bring a table `audit_event`. The author plans these migrations, and the application's team never does.[^POS-73054] Prisma ORM runs them, and checks the tables, in the same way as the application's, but separately from them.[^POS-22407] Copies of the extension's contract and migrations are kept in the application's repository.[^POS-47903] So when the team updates the package, the pull request shows what will change in the database ([Contract spaces](migrations/contract-spaces.md), [ADR 212](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). An extension that creates nothing in the database, such as the one for pgvector, has no contract of its own.[^POS-68219]

[^POS-68219]: **POS-68219.** An extension that needs tables in the database must bring a contract of its own that describes them, and the migrations that create them. *Applies to:* Extensions whose package installs something in the database. If a service creates the tables, as Supabase does, the extension brings a contract without migrations. An extension that creates nothing has no contract.
[^POS-73054]: **POS-73054.** The author of an extension must plan the migrations for its tables, and the application's team never does. *Applies to:* Every extension with tables of its own.
[^POS-22407]: **POS-22407.** Prisma ORM must run the migrations of an extension and check its tables in the same way as the application's, but keep the contract, the migrations and the signature of each apart. *Applies to:* Every extension with a contract of its own. On PostgreSQL and SQLite, one run applies all of them in one transaction, so a failure undoes all. On MySQL, MariaDB and MongoDB, they are completed one after the other.
[^POS-47903]: **POS-47903.** Copies of an extension's contract and migrations must be kept in the application's repository, so that a pull request shows what will change in the database. *Applies to:* Every extension with a contract of its own.

The tables can also belong to a service. Suppose that the team moves its database to Supabase, and lets Supabase sign its users in. Supabase creates a table for these users, `auth.users`, and changes it when it needs to. So the extension for Supabase brings a contract that describes this table, as the model `auth.AuthUser`, but no migrations.[^POS-68219] If the table differs from the contract, `db verify` only warns, as long as the application's own foreign keys to it are intact.[^POS-35131]

[^POS-35131]: **POS-35131.** A table or an enum type of Supabase that is missing or differs from the extension's contract must only be a warning. *Applies to:* `db verify` and `db sign`, for the schemas `auth` and `storage`, because Supabase owns them and changes them. This includes columns, indexes and constraints. What the extension's contract doesn't have there, such as a new table or the application's own policy on `storage.objects`, is reported only with `--strict`, and as a warning. Supabase's other schemas are never reported. The exception is a foreign key of the application to such a table: if the key or its table is gone, both commands fail, unless the application's own table has the control policy `observed`. A missing role is an error, too. *Why:* [The extension for Supabase](extensions/supabase.md), [The extension for Supabase: `db verify` warns about changed Supabase tables, and fails on a missing role](extensions/supabase.md#db-verify-warns-about-changed-supabase-tables-and-fails-on-a-missing-role)

A model of the application can now refer to `AuthUser`:[^POS-77934]

[^POS-77934]: **POS-77934.** A model of the application may refer to a model in the contract of an extension, like any other relation, with the name of the extension and a colon in front. *Applies to:* Every extension with a contract of its own, on SQL databases, such as `supabase:auth.AuthUser`. In TypeScript, the extension exports the model.

```prisma
model Profile {
  id       Uuid   @id @default(sql`gen_random_uuid()`)
  username String
  userId   Uuid   @unique
  user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
}
```

This is written like any other relation, with the name of the extension and a colon in front. The dot only separates the namespace `auth` from the model. The migration creates an ordinary foreign key, which the database enforces.[^POS-47866] `userId` needs a type that fits the column to which it refers, here `Uuid`, because Prisma ORM doesn't adapt the type.[^POS-72454] `onDelete: Cascade` lets the database delete a profile when Supabase deletes the user. Prisma ORM doesn't warn about this, because the team has written it on purpose.[^POS-85974]

[^POS-47866]: **POS-47866.** A relation of the application to a model of an extension must create an ordinary foreign key, which the database enforces. *Applies to:* SQL databases, unless the author declines the foreign key with `constraint: false`, as for any other relation.
[^POS-72454]: **POS-72454.** A field that refers to a column of an extension needs a type that fits this column: Prisma ORM doesn't adapt the field's type. *Applies to:* Foreign keys to tables of an extension. Whoever writes the model is responsible for it. *Why:* [Generated values](types-and-values/generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)
[^POS-85974]: **POS-85974.** A relation to a model of an extension may have any referential action, such as `onDelete: Cascade`, and Prisma ORM must not warn about it. *Applies to:* Foreign keys to tables of an extension.

The two contracts remain separate ([ADR 226](../../architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)):[^POS-18476]

[^POS-18476]: **POS-18476.** The contracts of the application and of an extension must remain separate. *Applies to:* Every extension with a contract of its own.

- **An extension can't refer to a model of the application.**[^POS-81661] References lead only from the one that uses something to the one that provides it.
- **The ORM client can't follow a relation to a model of an extension.** To load a profile's `AuthUser` by `include` is a type error, and is refused at run time as well.[^POS-35705] The relation is there for the foreign key.
- **Each model, enum and type belongs to one contract.**[^POS-76740] Several contracts can have models in the same *namespace*, on PostgreSQL a schema, such as `auth`.[^POS-67152] But if the application also declared a model `auth.AuthUser`, Prisma ORM would refuse to load the contracts, and name both. So the conflict shows while the models are written, and not when a migration runs.

[^POS-81661]: **POS-81661.** An extension must not refer to a model of the application. *Applies to:* Every extension with a contract of its own. References lead only from the one that uses something to the one that provides it.
[^POS-35705]: **POS-35705.** The ORM client must refuse to follow a relation to a model of an extension, as a type error and at run time. *Applies to:* Every relation of the application to a model in the contract of an extension.
[^POS-76740]: **POS-76740.** Each model, enum and type must belong to one contract, and Prisma ORM must refuse to load two contracts that declare the same one, and name both. *Applies to:* The contracts of an application and its extensions. The refusal comes when the contracts are loaded, and not when a migration runs.
[^POS-67152]: **POS-67152.** Several contracts may have models in the same namespace. *Applies to:* The contracts of an application and its extensions, for example in the PostgreSQL schema `auth`.

## On Supabase, the application chooses a role before it can query

On Supabase, the database itself can decide which rows somebody may see, by *row-level security*. The team turns this on for `Profile` with `@@rls` and writes a policy that a user may read only their own profile. To apply the policy, the database has to know which user it is, and the *role* in which a query runs, such as that of all users who have signed in. This role also needs to have been granted access to the table.

What `supabase()` creates therefore has no methods for queries.[^POS-83060] The application first says for whom it wants to query, and gets a client for this: `asUser` with the token of a user who has signed in, `asAnon` for a visitor who hasn't, or `asServiceRole` for trusted code on the server.[^POS-83060]

[^POS-83060]: **POS-83060.** The application must choose a role before it can query: what `supabase()` creates has no methods for queries, and `asUser`, `asAnon` and `asServiceRole` each give a client that has them. *Applies to:* The extension for Supabase. If it fell back to the role with which the application logs in, it could silently bypass row-level security, as the role `postgres` does. *Why:* [The extension for Supabase](extensions/supabase.md#asuser-asanon-and-asservicerole-each-give-a-client-for-one-role)

```ts
const userDb = await db.asUser(jwt);
const mine = await userDb.orm.public.Profile.select('id', 'username').all();
```

The query names no user, and still returns only their own profile.

The extension sets the role and the user on the database connection, before a query runs on it.[^POS-31955] If each query had to bring them along, one that lacked them would be enough to get rows that the user must not see, without any error. This could easily happen: a call of the ORM client can send several statements. So a client for a user never gives out a connection on which the user isn't set.[^POS-81174] No middleware can prevent this or undo it, because it happens below middleware ([ADR 230](../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-82572]

[^POS-31955]: **POS-31955.** The extension for Supabase must set the role and the claims on a connection before it runs a query there. *Applies to:* Every query for a user, for visitors who haven't signed in, or for `service_role`. The separate client for Supabase's own tables, `db.asServiceRole().supabase`, sets none. *Why:* [The extension for Supabase](extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards), [Extending the runtime](runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)
[^POS-81174]: **POS-81174.** A client for a role must never give out a connection without the role and the claims. *Applies to:* The extension for Supabase: the clients for a user, for visitors who haven't signed in and for `service_role`. *Why:* [The extension for Supabase](extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards), [Extending the runtime](runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)
[^POS-82572]: **POS-82572.** What an extension sends directly on a connection to set it up must not pass through middleware, so that no middleware can observe, move or remove it. *Applies to:* Extensions that extend the runtime of a SQL database, such as the one for Supabase. *Why:* [The extension for Supabase](extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards), [Runtime and middleware](runtime-and-middleware.md#an-extension-can-set-up-a-connection-so-that-no-middleware-can-undo-it), [Extending the runtime](runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)

A middleware that answers a query itself is another matter: the query doesn't reach the database then, and no policy is applied. Prisma ORM's cache therefore leaves out queries on a connection that is *held* for certain work, because it can have a role that decides which rows are returned.[^POS-91226] The connection of a client for a user is held in this way until the query has ended ([ADR 271](../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)). [Supabase](extensions/supabase.md) says more, also about Supabase's own tables.

[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Applies to:* Every read, also an annotated one. *Why:* [The extension for Supabase](extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards), [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-stored-result-can-be-wrong-for-a-read-in-a-transaction-or-on-a-connection-that-somebody-holds)

## A library integration connects a library such as Better Auth to the application's client

Better Auth is a library that signs users in. It needs tables, but leaves it to the application how to store its data. The package `@prisma/orm-better-auth` connects it to the application's client:

```ts
export const auth = betterAuth({
  database: prismaAdapter(db),
  emailAndPassword: { enabled: true },
});
```

This is no extension, because it adds nothing to Prisma ORM and uses only what is there.[^POS-55046] The tables for Better Auth's users and sessions are described by ordinary models in the application's contract.[^POS-15032] The integration compares the contract with what the library needs and says what is missing or doesn't fit. If the contract is a Prisma schema of Prisma 8 and only lacks models or fields, it also adds them when the developer asks for it.[^POS-17966][^POS-16727] It never changes a table.[^POS-78727] The team does that with a migration or `db update`, as for its own models.

[^POS-55046]: **POS-55046.** A library integration is no extension: it adds nothing to Prisma ORM and uses only what is there. *Applies to:* Packages that let a library, such as Better Auth, store its data through the application's client.
[^POS-15032]: **POS-15032.** A library integration must bring no contract, no models and no migrations of its own: the tables of the library are described by models in the application's contract. *Applies to:* Every library integration. The decision is to be looked at again for a library whose tables are the same in every application, and which the application never changes and never queries through its own client. *Why:* [Library integrations: Library integrations](extensions/connecting-another-library.md#library-integrations), [Library integrations: The library's models are part of the application's contract](extensions/connecting-another-library.md#the-librarys-models-are-part-of-the-applications-contract)
[^POS-17966]: **POS-17966.** A library integration must compare the application's contract with the models and fields that the library needs as this application has configured it, and report what doesn't fit. *Applies to:* Every library integration, wherever the library gives it an opportunity to run the check. It reports missing models and fields, fields of the wrong type, and fields that are optional or required where the library can't work with that. *Why:* [Library integrations](extensions/connecting-another-library.md#the-integration-checks-the-contract-for-missing-models-and-adds-them-on-request)
[^POS-16727]: **POS-16727.** A library integration may write into the Prisma schema only if the developer asks for it, and then must only add lines and leave every existing line as it is. *Applies to:* Every library integration, for a contract that is written in the Prisma Schema Language of Prisma 8. A contract in TypeScript, or one read from the schema of an earlier Prisma version, is never edited. *Why:* [Library integrations](extensions/connecting-another-library.md#the-integration-checks-the-contract-for-missing-models-and-adds-them-on-request)
[^POS-78727]: **POS-78727.** A library integration must never change the tables of the database, nor run `contract emit`, `db update` or a migration for the developer. *Applies to:* Every library integration, because this belongs to the way in which the application changes its database. *Why:* [Library integrations](extensions/connecting-another-library.md), [Library integrations: The integration checks the contract for missing models, and adds them on request](extensions/connecting-another-library.md#the-integration-checks-the-contract-for-missing-models-and-adds-them-on-request)

It brings no contract of its own, for four reasons ([ADR 328](../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)):[^POS-15032]

- It works through the application's client, and this client reaches only the application's contract.
- Which tables the library needs depends on how the application has configured it, so no contract in a package would fit.
- The application's own models can have ordinary relations to those of the library. A query can then load a user together with their posts.
- The library's tables change in the same migrations as the application's, and are reviewed in the same way.

[Library integrations](extensions/connecting-another-library.md) says more.

## An extension can't replace an existing type or function

If an extension could redefine a type or a function, adding a package could change what existing queries mean. So an extension can only add: new names, or an existing aggregate or generator function for its own types.[^POS-37567] It can't change the grammar of the Prisma Schema Language either.[^POS-87871]

[^POS-87871]: **POS-87871.** Only Prisma ORM itself may read the text of a Prisma schema, and no target or extension may bring code for this or change the grammar. *Applies to:* Every target and every extension. The exception is the text of a literal with a tag, which the type of the tag reads. *Why:* [Prisma Schema Language](data-contract/prisma-schema-language.md), [Prisma Schema Language: Targets and extensions can add blocks and types, but can't change the grammar](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Writing an extension](extensions/writing-an-extension.md#a-new-kind-of-database-object-consists-of-a-class-a-factory-function-and-a-block-for-the-prisma-schema)

If two extensions bring a function with the same name for the same type, Prisma ORM doesn't choose one.[^POS-43473] It refuses the combination when a command loads the config and when the client starts, and the error names both. If a later release of Prisma ORM adds a name that an extension uses, there are [other rules](extensions/writing-an-extension.md#prisma-orm-never-silently-replaces-an-extensions-function-with-its-own).

[^POS-43473]: **POS-43473.** If two extensions bring a function with the same name for the same type, Prisma ORM must refuse the combination and name both. *Applies to:* Query functions and aggregates, when a command loads the config and when the client starts. The same applies to two functions for lists, and if one of the two has no `self`. An aggregate and a query function of the same name are refused for any types, even if one extension brings both. Two methods under `using` with the same name for the same model are refused when the client starts, and are a type error when called. *Why:* [Writing an extension](extensions/writing-an-extension.md#an-extension-can-give-each-model-orm-client-methods-that-fit-its-fields)

Most names can't collide. The name of the extension stands before its types, as in `pgvector.Vector`.[^POS-98244] And two extensions can have a function with the same name if it is for different types.[^POS-79717] If another package brings a `cosineDistance` for a type of its own, the type of the field decides which one is meant, or in `fns` that of the first argument. If this is a plain value, such as a list of numbers, the call can be refused as ambiguous ([ADR 342](../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)).[^POS-19707]

[^POS-98244]: **POS-98244.** The types and tags that an extension adds must have the name of the extension as a prefix, as in `pgvector.Vector(1536)`. *Applies to:* Every extension. Only the family and the target add such names without a prefix, although they can have one, too, as in `pg.enum(…)`. *Why:* [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions-and-not-from-the-core), [How a default is written and stored](types-and-values/values-in-the-contract.md#prisma-orm-recognizes-the-type-of-a-value-by-how-it-is-written)
[^POS-79717]: **POS-79717.** Where several functions of extensions have the same name, the type of the first argument must decide which one is meant. *Applies to:* Functions that extensions register for queries on SQL databases. *Why:* [Plans, and new ways to write a query](queries/plans.md#the-syntax-tree-is-the-only-place-that-says-what-a-sql-query-means)
[^POS-19707]: **POS-19707.** If several extensions have a function of the same name, and the first argument of a call through `fns` doesn't show which one is meant, the call must be refused as ambiguous. *Applies to:* Query functions on SQL databases, if the first argument is a plain value, or has a type for which none of the functions is meant. The user can pass a column, or a parameter of a prepared statement that is declared with the type. The exception is a call for which only one of the functions remains when those are left out that a later release than 8.0 has added to the target or to one of Prisma's own extensions.

Sometimes a built-in function would be wrong for a new type. Encryption, for example, can turn the same text into different bytes each time. The SQL operator `=` would then find two equal values different, and a query would return no rows, without an error. The extension therefore doesn't declare that its type can be compared in this way, and the type has [neither `eq` nor `neq`](types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type).[^POS-73524] Instead, it offers a function under a name of its own, such as `cipherstashEq`.[^POS-91819] So whoever reads the query sees that this is another comparison ([ADR 214](../../architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md)).

[^POS-73524]: **POS-73524.** If a built-in operator would be wrong for the values of a type, its codec must not declare the trait that offers this operator. *Applies to:* Every codec, for example one for encrypted text, whose equal values can differ in the database. *Why:* [Writing an extension](extensions/writing-an-extension.md#adding-a-type-takes-a-data-type-codecs-and-a-name-such-as-pgvectorvector)
[^POS-91819]: **POS-91819.** If a built-in operator would give wrong results for a type of an extension, the extension must offer its own function under a name that begins with the name of the extension. *Applies to:* Every such type, such as `cipherstashEq` for encrypted text, so that whoever reads the query sees that this is another comparison. *Why:* [Writing an extension](extensions/writing-an-extension.md#adding-a-type-takes-a-data-type-codecs-and-a-name-such-as-pgvectorvector)

An extension also declares no *capabilities*.[^POS-58086] A capability says what a database or a connection can do, and an extension doesn't change that. What it brings is there as soon as the extension is added ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md), [Capabilities](databases/capabilities.md)).

[^POS-58086]: **POS-58086.** Neither an adapter nor an extension may declare capabilities. *Applies to:* Every adapter and every extension. What an extension brings is there as soon as the team has added it. *Why:* [Data contract](data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [The contents of contract.json](data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [Capabilities](databases/capabilities.md#the-target-descriptor-declares-the-capabilities-of-a-database-and-the-driver-those-of-a-connection)

## Anybody can write an extension with the interfaces that Prisma uses for its own

The interfaces are published as npm packages ([Principles](../principles.md)).[^POS-15084] So a company can support its product in Prisma ORM by itself, and a team can write an extension only for its own use, in its own repository.[^POS-46930]

[^POS-15084]: **POS-15084.** Anybody must be able to write an extension with published packages, the same that Prisma uses for its own. *Applies to:* Every interface for extensions.
[^POS-46930]: **POS-46930.** A team may keep an extension in its own repository, without publishing it. *Applies to:* Every extension.

Suppose that the team wants to know how much the views of its posts vary. Prisma ORM has no function for the standard deviation, but PostgreSQL has. So the team writes a small extension that adds the aggregate `stddev`, and names it in the same two lists. [Writing an extension](extensions/writing-an-extension.md) shows its code.

An extension can rely on what is Generally Available in Prisma ORM's packages: it stays compatible within a major version, apart from a few exceptions that the [versioning policy](../../oss/versioning.md#what-stays-compatible) lists.[^POS-12519] What isn't ready for this shows it in the version of its package, or in the name of the function, as in `preview_search`, and not by a switch in the core ([ADR 330](../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).[^POS-73625] In turn, an extension owes its users a stable interface. It follows semantic versioning, says with [which versions of Prisma ORM's packages](../../oss/versioning.md#for-extension-authors) it works, and offers another way before it removes something.[^POS-43034]

[^POS-12519]: **POS-12519.** What is Generally Available in Prisma ORM's packages must stay compatible for extensions within a major version. *Applies to:* Every extension, apart from the exceptions that the versioning policy lists.
[^POS-73625]: **POS-73625.** What isn't Generally Available yet must show it in the version of its package or in its name, and not by a switch in the core. *Applies to:* Every package that is published from Prisma ORM's repository, and everything that such a package exports, such as a function, a method, an option or a type, for example `preview_search`. A member of something that shows a lower level in its name, such as a method of a class `Ea_Session`, has at most that level and needs no level word of its own. An entry point and a capability have the level of their package. A flag, an environment variable and an error code belong to the command or function that uses them. How a command shows its level is decided in the design of the `prisma` tool. The version of a development build, such as `8.4.0-dev.1`, shows no level. For packages that somebody else publishes, it is a recommendation.
[^POS-43034]: **POS-43034.** An extension must follow semantic versioning, say with which versions of Prisma ORM's packages it works, and offer another way before it removes something. *Applies to:* Every published extension. What it has not declared Generally Available may change earlier.

Prisma ORM doesn't aim to define every feature that an extension could have, and runs no registry of extensions.[^POS-52187][^POS-53745] They are published on npm, and tools find them by the keyword `prisma-orm-extension` ([ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).[^POS-89454]

[^POS-52187]: **POS-52187.** Prisma must run no registry of extensions. *Applies to:* They are published on npm, or kept in a team's own repository.
[^POS-53745]: **POS-53745.** Prisma ORM isn't meant to define every feature that an extension could have. *Applies to:* Every extension.
[^POS-89454]: **POS-89454.** Tools must find packages for Prisma ORM by the keyword `prisma-orm-extension`, which each package lists, and not by its name. *Applies to:* Packages on npm that somebody other than Prisma publishes, and Prisma's own extensions, database packages and library integrations. A package that brings only a driver for a supported database isn't covered. *Why:* [Writing an extension](extensions/writing-an-extension.md#community-packages-should-be-named-prisma-orm-name-and-list-the-keyword-prisma-orm-extension)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Library integrations](extensions/connecting-another-library.md): The design of a library integration, a package that lets a library such as Better Auth store its data through the application's client: the two rules that every such package follows, with their reasons and their price, and who does what. For example: the integration can add missing models to a Prisma schema, but never changes a table. What such a package is, next to an extension, is explained on Extensions.
- [The extension for Supabase](extensions/supabase.md): How the extension for Supabase works: the clients for a user, for a visitor and for trusted code on the server, how the user gets onto the connection and off it again, how Supabase's own tables are checked and read, and why no query spans both contracts. For example: a missing role is an error, and a changed Supabase table only a warning. What extensions are in general is explained on Extensions.
- [Writing an extension](extensions/writing-an-extension.md): For authors of extensions: what an extension consists of, what it has to provide for each kind of thing that it adds, such as types, indexes, functions, methods, generated values, operations and tables, and which rules its code, its names and its versions follow. For example: an extension describes a new kind of index, but writes no SQL for it. What an extension is for, and what it can't change, is explained on Extensions.

**ADR**

- [ADR 017: Extension and Alternate Runtime Compatibility Policy](../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)
- [ADR 026: Conformance Kit & Certification Levels](../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md)
- [ADR 105: Contract extension encoding](../../architecture%20docs/adrs/ADR%20105%20-%20Contract%20extension%20encoding.md)
- [ADR 106: Canonicalization for extensions](../../architecture%20docs/adrs/ADR%20106%20-%20Canonicalization%20for%20extensions.md)
- [ADR 112: Target Extension Packs](../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)
- [ADR 113: Extension function & operator registry](../../architecture%20docs/adrs/ADR%20113%20-%20Extension%20function%20%26%20operator%20registry.md)
- [ADR 114: Extension codecs & branded types](../../architecture%20docs/adrs/ADR%20114%20-%20Extension%20codecs%20%26%20branded%20types.md)
- [ADR 118: Bundle inclusion policy for packs](../../architecture%20docs/adrs/ADR%20118%20-%20Bundle%20inclusion%20policy%20for%20packs.md)
- [ADR 212: Contract spaces](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)
- [ADR 214: Extension operator surface: namespaced replacement operators and the predicate/helper split](../../architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md)
- [ADR 226: Cross-contract foreign-key references](../../architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)
- [ADR 237: Supabase-internal access is a `service_role`-only secondary root](../../architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)
- [ADR 272: Packages contribute collection methods computed from a model](../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)
- [ADR 328: A library integration uses only published entrypoints, and its models live in the application's contract](../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)

**Design Doc**

- [Ecosystem Extensions & Packs](../../architecture%20docs/subsystems/6.%20Ecosystem%20Extensions%20%26%20Packs.md): Decides what an extension may contribute, when it ships a contract of its own, how an application's foreign keys refer to an extension's tables, and that there are no feature flags. Explains how a pack is built and where its code is loaded.

**Pages of other subjects that concern this one**

- [ADR 104: PSL extension namespacing & syntax](../../architecture%20docs/adrs/ADR%20104%20-%20PSL%20extension%20namespacing%20%26%20syntax.md) (Prisma Schema Language): An extension adds to the Prisma schema language under a namespace of its own, as in `pgvector.Vector(...)`. It is composed in `prisma.config.ts` and never activated in the schema, and emitting runs none of its code. The contract lists it with its version under `extensions`, which no hash covers. The attributes in its examples, such as `@vector.column`, no longer hold.
- [ADR 116: Extension-aware migration ops](../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md) (Migrations): An extension such as pgvector brings its own migration operations, with checks and names that don't depend on chance. Its checks are in the form of the database family. A PostgreSQL extension that they need is an entity of the contract, and nothing infers it (ADR 312). A vector index is declared as an expression index, with an index type that the pgvector package registers.
- [ADR 126: PSL top-level block SPI](../../architecture%20docs/adrs/ADR%20126%20-%20PSL%20top-level%20block%20SPI.md) (Prisma Schema Language): An extension or target adds a new kind of top-level block to the Prisma schema language, such as `policy_select`, by describing it as data: a descriptor claims the keyword, and a factory turns the block into a contract entity. Only the framework parses. Each keyword is claimed once. A block whose valid keys depend on a case gets several keywords. How it declares its values is in ADR 262.
- [ADR 170: Pack-provided type constructors and field presets](../../architecture%20docs/adrs/ADR%20170%20-%20Pack-provided%20type%20constructors%20and%20field%20presets.md) (Types and values): Families, targets and extensions contribute the type constructors with which a schema names a column's type. The framework defines only their shape and how they combine. Two contributors with the same name are an error, and no one overrides another. Only a family or target may use a name without a namespace; an extension writes `pgvector.Vector(1536)`. Field presets no longer exist: see ADR 275.
- [ADR 206: Operations as TypeScript functions](../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md) (Queries): Who adds a query operation, such as `cosineDistance`, writes a TypeScript function: its signature is the type that users see, and its body builds the syntax tree. The hint `self` says on which fields the ORM client offers it. A database's own operations come from its target, not its adapter. Overloads say when the result can be null, and the one for nullable operands comes last.
- [ADR 210: Index-type registry](../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md) (Data contract): The database target and the extensions of a contract register which types of index it can name, each with a validator for its options. An unknown type or a wrong option is refused when the contract is built, and not when it is loaded. An extension can only register an access method of the database, such as `bm25`, and brings no code that writes SQL. A changed index is dropped and created again.
- [ADR 213: Codec lifecycle hooks](../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md) (Migrations): A codec can add its own operations to a migration when a column that uses it is added, dropped or altered, with the hook `onFieldEvent`. The hook runs only while planning, can't read the database, and adds operations to the application's migration only, after those that change the structure. PostgreSQL and SQLite call it.
- [ADR 221: Contract IR is structured as two planes (`domain` and `storage`) with a uniform entity coordinate and a pack-contributed entity-kind mechanism](../../architecture%20docs/adrs/ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md) (Data contract): Everything in a contract stands in `domain`, what the application models, or in `storage`, what the database holds. In both it is identified by plane, namespace, kind and name. So `auth.User` and `public.User` are two models. References are objects, never strings with dots. `domain` may refer to `storage`, but not the reverse. Database packages can add kinds, such as policies.
- [ADR 224: Control policy: a framework-locked vocabulary with family-owned dispatch](../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md) (Migrations): Each stored object in a contract has a control policy, which says whether Prisma may change it and how strictly it is checked: `managed` (the default), `tolerated`, `external` or `observed`. It comes from the object, or else from the contract's default. Only the framework adds values. Under the default `external`, no object can be managed. Columns and namespaces have no policy of their own.
- [ADR 225: Three-layer extensibility for pack-contributed entity kinds](../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md) (Data contract): An extension or target can add a new kind of thing to the contract, such as a row-level security policy. It registers a class, a factory and, if users write it in the Prisma schema language, a description of the block there. One string, the discriminator, connects the three, and loading fails if a block has no factory. The framework never contains the name of a contributed kind.
- [ADR 230: Runtime target layer: session-coupled connections](../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md) (Runtime and middleware): On Supabase, the user's role is set on the connection, not on each call, so no query on the application's own contract can run without it (exception: ADR 237). The client for a role never hands out a connection without one. After use, the connection is reset, or destroyed if that fails. Each target has its own runtime class, which extensions may extend. All other code depends on the interfaces.
- [ADR 254: Data types and casts](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md) (Types and values): Each value has a data type, such as `pg/int8`. It alone defines the type's name in the database, its parameters, and the one form of a value in the contract. A codec only converts this value for the application and the database. A written value needs the column's type, or a cast that this type declares, and is never rounded. Dates, JSON and bytes have a tag, but MongoDB's calendar date is text.
- [ADR 270: ORM queries use the query builder's functions and a model's indexes](../../architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder%27s%20functions%20and%20a%20model%27s%20indexes.md) (Queries): In the SQL ORM, the callbacks of `where` and `orderBy` get a second argument, `{ fns, indexes }`: the functions of the SQL query builder, also those of extensions, and the model's indexes by name. So an ORM query can search a full-text index over several fields without repeating its definition. Both query interfaces share this code. MongoDB has neither.
- [ADR 289: Prisma 8 has no `$extends` client extensions](../../architecture%20docs/adrs/ADR%20289%20-%20Prisma%208%20has%20no%20%24extends%20client%20extensions.md) (Runtime and middleware): Prisma 8 never gets `$extends`, because packages and middleware cover it. Use middleware to log, cache, trace or rewrite queries, an extension package for new types, functions and operators, and a collection class for query methods of your own. A package can also add methods to every collection of a model.
- [ADR 308: Community packages are named `prisma-orm-<name>`](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md) (Packages and layering): A package for Prisma 8 that somebody else publishes is named `prisma-orm-<name>`, or `@scope/prisma-orm-<name>`, whatever it adds, and lists the keyword `prisma-orm-extension`. The name has no word for the kind of package. Tools find packages by the keyword. The name is only a recommendation, but `prisma orm init --target` refuses an unknown package without the keyword.
- [ADR 312: A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants](../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md) (Data contract): The application declares each PostgreSQL extension that it needs in its contract, such as `extension vector {}`, in the schema that it chooses. Prisma creates and verifies it, and records no version. A Prisma extension that declares one is refused. `db sign` refuses an extension's contract space if a migration that the space requires hasn't run. `contract emit` writes the files of these spaces.
- [ADR 313: Postgres extension packs are published by tier](../../architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md) (Packages and layering): Packs for the extensions that PostgreSQL ships and marks as trusted, such as `citext`, share one package, `@prisma/orm-postgres-contrib`, with entry points for each. Those for its other extensions share a second package. Each third-party extension, such as pgvector, has its own package. Once published, a pack never moves to another package.
- [ADR 329: An application lists the platform packages, and our packages name each other as peers](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md) (Packages and layering): Our packages name each other as peer dependencies, never as ordinary ones, and the application lists them all, so that it has one copy of each. `prisma orm init` writes the lines. An extension names the platform packages, not a facade, except Supabase's. The engine of the `prisma` tool isn't listed. The tool refuses ORM commands if its copy of our packages isn't the application's.
- [ADR 342: A name we add never hides or breaks a name a user or an extension chose](../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md) (Versions and support): `db` holds only our names, and `db.orm`, `db.sql` and `db.enums` only those of the contract. Where names are shared, the one already written wins over one we add after 8.0. Two packages may use one operation name for different codecs, but not for the same one. Extensions can't take the names that 8.0 has. If a target later adds an extension's name on the same codec, the client refuses to start.
- [ADR 347: An aggregate's result type is contributed per operation and input](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md) (Queries): Each SQL target or extension declares its aggregates and what they return for which input, and may add new ones such as `median`. `count`, and `sum` over fixed-width integers, return a `number` and fail outside the safe range instead of rounding. `countBigInt`, `sumBigInt` and `avgDecimal` are exact.
- [ADR 351: A filter value that is `undefined` is refused](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md) (Queries): In both ORM clients, `undefined` as a filter value is an error, at compile time where the types show it and always at run time. It means neither "leave this out", as in Prisma 7, nor "is null". Use `with` for an optional filter, and `null` for rows without a value. In written data, it leaves the field out, but a prepared parameter refuses it.
- [ADR 365: The CLI and Prisma ORM provide no preflight service](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md) (Migrations): A service that evaluates a migration before the deploy, to find out whether it would fail, comes from the user's stack: a target or an extension provides it as an optional capability. Prisma ORM hands the migration to it and shows the result. The Prisma platform is expected to offer one, with the same access as everybody else.

**Pages that aren't binding**

- [Contract-spaces overhead measurement](../../architecture%20docs/perf/contract-spaces-overhead.md): How much time does an extension with its own contract space add when a database is set up? A single measurement of three functions: about 60 to 80 microseconds for each extension. It didn't measure the whole of `emit` and `db init`, and the script isn't in the repository.
- [Community Generator → Prisma 8 Extension Analysis](../../reference/community-generator-migration-analysis.md): What would the 37 community generators of earlier Prisma versions become in Prisma 8? For each, the study names the need behind it, such as validation, GraphQL or diagrams, and how a library that reads the contract could meet it. It also proposes which authors to approach first. Written when Prisma 8 supported only SQL databases.
- [Framework Integration Analysis for Prisma 8](../../reference/framework-integration-analysis.md): What do frameworks such as Next.js, NestJS and Hono need from Prisma 8? A study from early 2026 on connections in servers, serverless functions and edge runtimes, React Server Components, streaming, and emitting the contract during development, with gaps and an order of priority. Several of the gaps have since been closed.

<!-- recall:end -->
