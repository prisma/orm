---
type: Subject Page
title: "Extensions"
description: "How a package adds types, functions, indexes or tables to Prisma ORM, and why an added type works like a built-in one. It follows vector search from the config through the contract and a migration to a query. For example: an extension adds types and functions, and never replaces existing ones. Also when raw SQL, middleware or a function of your own is enough."
x-belongs-to: /design/overview.md
x-presents: [POS-37567]
---

# Extensions

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

An *[extension](../glossary.md#extension)* is a package that adds types, functions, indexes or tables to Prisma ORM.[^TRM-950640] You use what it adds in your models and queries like what is built in.[^POS-47442] Prisma ORM has no vector search built in, for example, and you don't have to wait for us to add it: you install the package `@prisma/orm-extension-pgvector`.

[^TRM-950640]: **TRM-950640.** **Extension** An extension is a component that adds features to Prisma ORM, such as data types, operations of a database or behaviour of its own; in the wide sense, it is every part that is built on the public interface of Prisma ORM, such as the support for a database. *Explained in:* [Glossary](../glossary.md#extension)
[^POS-47442]: **POS-47442.** A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types. *Scope:* Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`. *Explained in:* [Queries](queries.md#an-extension-can-add-query-functions-or-a-new-way-to-write-queries), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-target-declares-what-the-aggregates-of-its-database-return)

With this extension, an application can show five similar posts beside each post, which is the example on this page. A language model computes an *embedding* from the text of each post, a list of 1,536 numbers. The nearer two embeddings are to each other, the more similar are the posts. PostgreSQL can store such lists and search them if *pgvector* is installed on the server.

An added type can work like a built-in one because PostgreSQL's own types are added in the same way. The *framework*, the part of Prisma ORM that serves every database, contains no column type, no query function and no query language of any of them.[^POS-19607] [^POS-78413] Packages describe these: what a type is called in the database, how its values are converted, which SQL a function becomes. From such descriptions, Prisma ORM makes the *[contract](../glossary.md#contract)*, plans migrations and runs queries.[^POS-322614] It doesn't matter whether a description comes from our package for PostgreSQL or from somebody else's. We build our own with the same tools that everybody has.[^POS-99283] Prisma's query builder and ORM client, too, are packages that are built on them.[^POS-36793]

[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Scope:* All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Explained in:* [Glossary](../glossary.md#framework-component), [Principles](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Databases](databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own)
[^POS-78413]: **POS-78413.** The core must have no type of any database: it defines only in which form a target or an extension describes a type, and by which rules their types are combined. *Scope:* All code of the framework. *Explained in:* [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions)
[^POS-322614]: **POS-322614.** An extension must describe what it adds, and Prisma ORM decides when and where the description is used. *Scope:* Every type, function, kind of index and other thing that a target or an extension adds, in the same way for each. A description can contain functions, such as the one that returns the SQL of a query function, which Prisma ORM calls when it needs them. Middleware isn't described.
[^POS-99283]: **POS-99283.** Prisma's own extensions must use the same interfaces as an extension from somebody else. *Scope:* Every extension in this repository. The one for Supabase also uses names below Generally Available that are kept for Prisma's own extensions. *Explained in:* [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#all-packages-for-one-database-are-in-one-folder)
[^POS-36793]: **POS-36793.** The support for each database, the query builders and the ORM client must be built on the same public interfaces that anybody can use for an extension. *Scope:* Prisma's own packages. *Explained in:* [Glossary](../glossary.md#extension), [Principles: An open framework: the core team must never be the bottleneck](../principles.md#an-open-framework-the-core-team-must-never-be-the-bottleneck), [Principles: Stewards, not gatekeepers: we don't decide what others build on Prisma ORM](../principles.md#stewards-not-gatekeepers-we-dont-decide-what-others-build-on-prisma-orm), [Purpose](../purpose.md#what-this-project-is)

So what can be built as a package isn't built into the core, the small center of the framework, however many applications need it.[^PRI-852760] The core stays small, your application carries only the extensions that it uses,[^POS-77132] and nobody has to wait for Prisma's core team.[^PRI-954905]

[^PRI-852760]: **PRI-852760.** **Thin core, fat targets** What can be built outside the core of Prisma ORM isn't built into it, and what is particular to a database stands in the extension for this database. *Explained in:* [Principles](../principles.md), [Principles: Thin core, fat targets: what can be built outside the core isn't built into it](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Purpose](../purpose.md#what-this-project-is)
[^POS-77132]: **POS-77132.** The core of Prisma ORM must contain nothing that belongs to an extension, so that an application carries only the extensions that it uses. *Scope:* Every extension.
[^PRI-954905]: **PRI-954905.** **The core team must never be the bottleneck** Anybody can build on Prisma ORM and change its code without waiting for the core team, which is never the bottleneck. *Explained in:* [Principles: Principles](../principles.md#principles), [Principles: An open framework: the core team must never be the bottleneck](../principles.md#an-open-framework-the-core-team-must-never-be-the-bottleneck)

PostgreSQL calls additions to its server *extensions*, too, and pgvector is one of them. On this page, such an addition is always called a PostgreSQL extension.

## You add an extension in the config and in the client

An extension is used only if your code names it,[^POS-74716] because Prisma ORM doesn't look for installed packages.[^POS-53372] The config is for the commands, such as `contract emit`:[^POS-14178]

[^POS-74716]: **POS-74716.** The code of the project must name each extension that it uses: installing or importing the package doesn't add it. *Scope:* Every extension. An import of the package can still make TypeScript know its methods under `using`.
[^POS-53372]: **POS-53372.** Prisma ORM must not search for packages of extensions. *Scope:* Every command and every client.
[^POS-14178]: **POS-14178.** A team has to name an extension both in the config, for the commands, and in the client, for the queries. *Scope:* Most extensions, such as the one for pgvector. Middleware is named only in the client's list `middleware`. The extension for Supabase is named in the config, and in the application its own function `supabase()` creates the client. A contract in TypeScript names the extension, too.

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

The client is for the queries of your application:[^POS-14178]

```ts
// src/prisma/db.ts
import pgvector from '@prisma/orm-extension-pgvector/runtime';

export const db = postgres({ contract, url, extensions: [pgvector] });
```

The two files import different parts of the package, so your application doesn't load code that only the commands need.[^POS-35616] If you write your models in TypeScript, you name the extension there, too. The one for Supabase has a client of its own: you create it with `supabase()` instead of `postgres()`.[^POS-14178]

[^POS-35616]: **POS-35616.** An application must not load the code of an extension's package that only the commands use. *Scope:* Every extension that is a package of its own, through separate entry points. An extension that a team keeps in the application's code can have both descriptors in one file.

Nothing else adds an extension.[^POS-74716] A Prisma schema can use what an extension brings, but can't add one.[^POS-16721] So whoever reads your config and your client knows what is in use. If your models use a type of an extension that the config lacks, `contract emit` stops and names it.[^POS-38610]

[^POS-16721]: **POS-16721.** The team must add an extension of Prisma ORM in `prisma.config.ts`, and not in the Prisma schema. *Scope:* Every extension of Prisma ORM except middleware, which is named only in the client's list `middleware`. The client needs most extensions in its own list, too. `extension postgis {}` in a Prisma schema declares an extension of PostgreSQL. *Explained in:* [Glossary](../glossary.md#extension), [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar)
[^POS-38610]: **POS-38610.** If the models name a type or a model of an extension that the config doesn't name, `contract emit` must fail, name the extension and say what to do. *Scope:* Names with the extension in front, such as `pgvector.Vector(1536)` or `supabase:auth.AuthUser`. A kind of index has no such prefix, and is refused as unknown. A PostgreSQL extension that a Prisma 7 schema lists needs no extension of Prisma ORM, unless a column is to have its type.

Once your models and queries no longer use an extension, you can take it out again. If it has created tables, the removal alone doesn't delete them, but the next `db update` plans to drop them, with their data, and normally asks you first ([Contract spaces](migrations/contract-spaces.md#after-an-extension-is-removed-db-update-plans-to-drop-its-tables)).[^POS-925624]

[^POS-925624]: **POS-925624.** After an extension has been removed from the config, `db update` must plan to drop its tables, like any others that no contract lists. *Scope:* Every extension that has created tables, once the models and queries of the application no longer use it. `db update` asks before the loss, unless the data protection policy of the database permits it without a question or forbids it. The removal alone, `contract emit` and `db migrate` leave the tables. On PostgreSQL, `db update` also leaves tables in a schema that neither the application's present contract nor the one in its signature lists.

## `contract.json` lists an extension's types and indexes as data

The contract contains no code of an extension,[^POS-50681] only the types and indexes that your models take from it. Your application needs them from its database like its tables and columns, so they are in `contract.json` in the same way. For the similar posts, you add the embedding and an index to the model:

[^POS-50681]: **POS-50681.** What an extension adds to a contract must stand in `contract.json` as data, without any code of the package, so that a tool can read and compare contracts without the package. *Scope:* Every extension.

```prisma
extension vector {}

model Post {
  // … the fields from before
  embedding pgvector.Vector(1536)?

  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "post_embedding")
  @@map("posts")
}
```

- **`extension vector {}`** is about the PostgreSQL extension, which PostgreSQL knows by the name `vector`. With this line, you state that your database must have it.[^POS-42494] The package can't do this for you. A database can have pgvector only once, and in which schema is for your project to decide. So Prisma ORM refuses a package that declares a PostgreSQL extension.[^POS-89367] If you forget the line, Prisma ORM doesn't warn you, and on a database without pgvector, the migration fails and is rolled back.[^POS-13682]
- **`pgvector.Vector(1536)`** is the type from the package, with the length of the list.
- **The index** makes the search fast. `hnsw` is the kind of index, and also comes from the package. `vector_cosine_ops` is a word of pgvector itself. It prepares the index for the cosine distance, by which you are going to search.

[^POS-42494]: **POS-42494.** The author must declare in the contract each PostgreSQL extension that the database must have, such as `extension postgis {}`. *Scope:* PostgreSQL. A Prisma extension that brings types for it is added to the config, and doesn't declare it. *Explained in:* [Glossary](../glossary.md#extension)
[^POS-89367]: **POS-89367.** Prisma ORM must refuse a package whose contract declares a PostgreSQL extension, because only the application may declare one. *Scope:* Every extension of Prisma ORM for PostgreSQL. A database can have the PostgreSQL extension only once, and in which schema it belongs is a decision of the project. *Explained in:* [Glossary](../glossary.md#extension)
[^POS-13682]: **POS-13682.** The author has to notice without help from Prisma ORM if the contract lacks the declaration of a PostgreSQL extension that a type needs. *Scope:* PostgreSQL, for example a field of the type `pgvector.Vector` without `extension vector {}`. Prisma ORM gives no warning. On a database without the PostgreSQL extension, the first migration that needs the type fails and is rolled back.

`contract emit` checks the options of the index before a database is involved, because the package has described which ones there are.[^POS-92113] So it tells you if you have misspelled one.[^POS-52371]

[^POS-92113]: **POS-92113.** Prisma ORM must check what an extension has brought into the contract against the description that the extension gives. *Scope:* The arguments of types and blocks, and the options of index types. A name that nothing in the config brings, and a reference to an entry that isn't there, are refused. The functions of an extension that turn a block into an entry of the contract can also refuse what can't be valid. *Explained in:* [Emitting the contract](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database)
[^POS-52371]: **POS-52371.** `contract emit` must already report an option of an index that the extension doesn't know. *Scope:* Every kind of index that an extension adds, if the check that it brings for the options refuses unknown ones.

The framework doesn't have to know what a vector is in order to notice that the column or the index is new or has changed.[^POS-795681] And the same models always give the same contract, as long as the version of the package is the same, because an extension may use neither the network nor the file system nor the database while the contract is made.[^POS-29234]

[^POS-795681]: **POS-795681.** Prisma ORM must recognize a new or changed column or index of an extension's type without the framework knowing what the type means. *Scope:* Every type and kind of index that an extension adds, because the contract has it as data that can be compared.
[^POS-29234]: **POS-29234.** While a contract is emitted, an extension must not use the network, the file system or the database, so that the same models always give the same contract. *Scope:* Every extension, with the same version of its package.

When you deploy, `db migrate` and `db verify` go by the files in your repository, and not by what the package says.[^POS-37017] So what they run and check is what you have reviewed.

[^POS-37017]: **POS-37017.** Running and verifying the migrations of an extension must work from the files in the repository of the user, without the package of the extension. *Scope:* Every extension with a contract space, in CI and in production.

## Your own migrations add an extension's types and indexes

`migration plan` writes what the database needs for an extension's types and indexes into your own migration.[^POS-85582] It compares the new contract with the earlier one, as always, and here writes three operations: enable pgvector in the database, add the column, and create the index. A PostgreSQL extension that you declare is enabled before the columns that use it are created, unless your contract says that something else manages it.[^POS-94466] These are the same kinds of operations as for a table of your own. You review their SQL and run them with `db migrate` ([Migrations](migrations.md)).

[^POS-85582]: **POS-85582.** The changes for the types and indexes of an extension must stand in the application's migration as finished SQL, which the team reviews. *Scope:* Migrations on SQL databases that `migration plan` writes.
[^POS-94466]: **POS-94466.** A migration must install the PostgreSQL extensions that the contract declares before it creates the tables and columns that use their types. *Scope:* PostgreSQL. The exception is an extension whose control policy is `external` or `observed`, which Prisma ORM never installs.

An extension can also add an operation to your migration.[^POS-28812] On PostgreSQL and SQLite, `migration plan` calls a function of the extension when a column of its type is added, changed or dropped.[^POS-77863] What the function returns is in the migration that you review.[^POS-49963] An extension that encrypts values may need this, for example, to register each column that can be searched. Its author can't write a migration for that, because only your models say which columns there are ([Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-operations-to-a-migration)).

[^POS-28812]: **POS-28812.** A migration may contain operations that an extension brings, under the same rules as all others. *Scope:* Every migration, the application's included, and every extension. The operations have a class and are written to `ops.json`. They have checks before and after, with the same exceptions as other operations: where the effect can't be checked reliably, the check afterwards can be weaker or missing, and a change of data whose author leaves out the query `check` has no checks at all.
[^POS-77863]: **POS-77863.** Prisma ORM must call a function of an extension while it plans a migration whenever a column of the extension's type is added, dropped or altered. *Scope:* PostgreSQL and SQLite, for codecs that have the function `onFieldEvent`, in the application's contract. It isn't called if only the codec of a column changes. *Explained in:* [Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-operations-to-a-migration)
[^POS-49963]: **POS-49963.** The operations that an extension returns for a column of its type must become part of the application's migration. *Scope:* Codecs with the function `onFieldEvent`. *Explained in:* [Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-operations-to-a-migration)

## Queries call an extension's functions like built-in ones

Every vector field has the function `cosineDistance` as a method, because the package for pgvector has described it.[^POS-47442] The function computes how far two vectors are from each other. The package says for which type it is, what it returns, and which SQL it becomes. If `embedding` is the vector of the present post, this query finds the posts that are near enough:

```ts
db.orm.public.Post.where((other) => other.embedding.cosineDistance(embedding).lt(0.5))
```

TypeScript checks the argument and knows the result. The function also exists in the query builder.[^POS-47442] And your middleware sees that it was called, without having to read SQL.[^POS-98287]

[^POS-98287]: **POS-98287.** The plan must record which function of an extension is called with what, so that middleware sees it without reading SQL. *Scope:* Every function that an extension brings for queries on SQL databases. It is a node of the syntax tree. *Explained in:* [Queries](queries.md#an-extension-can-add-query-functions-or-a-new-way-to-write-queries), [Plans, and new ways to write a query](queries/plans.md#a-sql-querys-syntax-tree-contains-its-whole-meaning)

An extension can also add whole methods to a model, which it works out from the model's fields and indexes.[^POS-51602] `Post` has a vector called `embedding`, so pgvector's package gives it the method `embedding_nearest`. This query finds the five similar posts with it:

[^POS-51602]: **POS-51602.** The methods that a package works out from each model for the ORM client must stand under `using`. *Scope:* Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`. *Explained in:* [The ORM client](queries/orm-client.md#you-can-share-part-of-a-query-as-a-method-or-function)

```ts
const similar = await db.orm.public.Post
  .where((other) => other.id.neq(post.id))
  .using.embedding_nearest(embedding)
  .limit(5)
  .all();
```

`embedding_nearest` sorts the posts by their distance to the present one. Posts without an embedding come last, or are left out if PostgreSQL uses the index.[^POS-527010] Such methods are under `using`, so their names can't collide with methods of the ORM client or with your own.[^POS-51602] If two extensions have the same name there for one model, Prisma ORM refuses the combination.[^POS-43473]

[^POS-527010]: **POS-527010.** The method `<field>_nearest` of the extension for pgvector must return the records whose vector is nearest to the given one first, and may leave out records without a vector. *Scope:* Every field of the type `pgvector.Vector`, by the cosine distance. Records without a vector come last, or are left out if PostgreSQL uses the index.
[^POS-43473]: **POS-43473.** If two extensions bring a function with the same name for the same type, Prisma ORM must refuse the combination and name both. *Scope:* Query functions and aggregates, when a command loads the config and when the client starts. The same applies to two functions for lists, and if one of the two has no `self`. An aggregate and a query function of the same name are refused for any types, even if one extension brings both. Two methods under `using` with the same name for the same model are refused when the client starts, and are a type error when called. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#begin-a-functions-name-with-the-name-of-your-extension)

The package also has a *[codec](../glossary.md#codec)* for its type, the part that converts values between the database and your application.[^POS-69424] You write and read an embedding as a list of numbers. When you read one, its type is `Vector<1536>`, so TypeScript doesn't let you use it where a vector of another length, or of another package, is expected.[^POS-64305]

[^POS-69424]: **POS-69424.** An extension that adds a type to the contract must also bring a codec for it. *Scope:* Every type that an extension adds, unless a codec of the target already converts its values.
[^POS-64305]: **POS-64305.** An extension may give the values of its type a TypeScript type of their own, so that they can't be mixed up with others. *Scope:* Every extension, such as `Vector<1536>` of the one for pgvector. *Explained in:* [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions)

These functions and methods work only on a client to which you have added the extension.[^POS-68402] TypeScript shows the methods under `using` as soon as one file of your program imports the package, also on other clients.[^POS-74716]

[^POS-68402]: **POS-68402.** A function of an extension must exist in queries only if the team has added the extension to the client. *Scope:* Every function that an extension brings for queries on SQL databases. Installing the package isn't enough. *Explained in:* [Queries](queries.md#an-extension-can-add-query-functions-or-a-new-way-to-write-queries)

## An extension adds types and functions, and never replaces existing ones

An extension can't redefine what Prisma ORM or another extension has, because installing it could then change what your existing queries mean.[^POS-37567] It also can't change the grammar of the Prisma Schema Language.[^POS-87871] For its own types, it can bring an aggregate that exists already, such as `avg`. A type of an extension always has a prefix, as in `pgvector.Vector`.[^POS-98244] Types without one, and attributes for models such as `@@map` above, come only from the packages that support the database itself, its *[target](../glossary.md#target)* and its *[family](../glossary.md#family)*.[^POS-64273]

[^POS-37567]: **POS-37567.** An extension must not replace anything that Prisma ORM or another extension already has. *Scope:* Every extension, because adding a package could otherwise change what existing queries mean. An extension can add new names. It can also bring an existing aggregate or generator function for its own types, as the one for pgvector brings `avg` and `sum` for vectors. Two extensions may have a query function of the same name for different types. The name of a query function that a SQL target has in release 8.0 is refused for every type. A built-in function, or a method of a field or of the ORM client, that Prisma ORM has added after release 8.0 isn't protected in this way: if an extension uses its name, the extension's is called. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#begin-a-functions-name-with-the-name-of-your-extension)
[^POS-87871]: **POS-87871.** Only Prisma ORM itself may read the text of a Prisma schema, and no target or extension may bring code for this or change the grammar. *Scope:* Every target and every extension. The exception is the text of a literal with a tag, which the type of the tag reads. *Explained in:* [Prisma Schema Language](data-contract/prisma-schema-language.md), [Prisma Schema Language: Prisma Schema Language](data-contract/prisma-schema-language.md#prisma-schema-language), [Prisma Schema Language: Targets and extensions can add blocks and types, but no new grammar](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar)
[^POS-98244]: **POS-98244.** The types and tags that an extension adds must have the name of the extension as a prefix, as in `pgvector.Vector(1536)`. *Scope:* Every extension. Only the family and the target add such names without a prefix, although they can have one, too, as in `pg.enum(…)`. *Explained in:* [Glossary](../glossary.md#namespace), [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar), [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions), [How a default is written and stored](types-and-values/values-in-the-contract.md#a-defaults-type-follows-from-how-you-write-it)
[^POS-64273]: **POS-64273.** Attributes for fields may come only from the family, and attributes for models only from the family and the target. *Scope:* Attributes of fields and of models in a Prisma schema. The attributes of a block come from whoever adds the block, also from an extension. *Explained in:* [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar)

An extension also can't add a *[capability](../glossary.md#capability)*, a feature that you require of your database or connection. A capability is a fact about these two, and installing a package doesn't change it.[^POS-58086]

[^POS-58086]: **POS-58086.** Neither an adapter nor an extension may declare capabilities. *Scope:* Every adapter and every extension. What an extension brings is there as soon as the team has added it. *Explained in:* [Glossary: Extension](../glossary.md#extension), [Glossary: Adapter](../glossary.md#adapter), [Glossary: Descriptor](../glossary.md#descriptor), [Capabilities](databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections)

If a built-in function would give wrong results for a new type, the author of the type leaves it out,[^POS-73524] and offers a function with another name. Encryption, for example, can turn the same text into different bytes each time. A comparison with `eq` would then find no row, and you would get no error. The extension of CipherStash, a service for encryption, therefore called its function `cipherstashEq`.[^POS-91819] Whoever reads the query sees that this is another comparison.

[^POS-73524]: **POS-73524.** If a built-in operator would be wrong for the values of a type, its codec must not declare the trait that offers this operator. *Scope:* Every codec, for example one for encrypted text, whose equal values can differ in the database.
[^POS-91819]: **POS-91819.** If a built-in operator would give wrong results for a type of an extension, the extension must offer its own function under a name that begins with the name of the extension. *Scope:* Every such type, such as `cipherstashEq` for encrypted text, so that whoever reads the query sees that this is another comparison.

If two extensions have a function with the same name, the type of the column decides which one is meant.[^POS-79717] So your query above stays as it is if you add a second extension that also has a function `cosineDistance`, for another type. If both are for the same type, Prisma ORM refuses the combination and names the two packages, when a command loads the config and when the client starts.[^POS-43473]

[^POS-79717]: **POS-79717.** Where several functions of extensions have the same name, the type of the first argument must decide which one is meant. *Scope:* Functions that extensions register for queries on SQL databases. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours), [Plans, and new ways to write a query](queries/plans.md#a-sql-querys-syntax-tree-contains-its-whole-meaning)

Functions can also be called on an object `fns`, which the query builder and the ORM client pass to your callbacks beside the fields `f`. There, the type of the first argument decides:[^POS-79717]

```ts
fns.cosineDistance(f.embedding, embedding)  // a column comes first: clear
fns.cosineDistance(embedding, f.embedding)  // a list of numbers comes first: clear only while one extension has the function
```

Put the column first. Then such a call always keeps its meaning.[^POS-398486]

[^POS-398486]: **POS-398486.** In a call through `fns`, the column should come first, so that the call always keeps its meaning. *Scope:* Query functions of extensions on SQL databases that take a column and a plain value. With a plain value first, the call can be refused as ambiguous, or change its meaning, once a second extension has a function of the same name.

If a plain value comes first and two extensions have the function, the call is refused as ambiguous.[^POS-19707] In one case, it isn't refused, and a call that you have already written changes its meaning without an error. If you call a function that Prisma ORM or one of our own extensions has gained after release 8.0, and then add another extension that has a function of the same name for another type, your call goes to that one.[^POS-41102] We accept this because the same rule protects calls to an extension's function: if a later release of ours brings the same name for another type, they go on meaning what they did[^POS-59886] ([ADR 342](../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)).

[^POS-19707]: **POS-19707.** If several extensions have a function of the same name, and the first argument of a call through `fns` doesn't show which one is meant, the call must be refused as ambiguous. *Scope:* Query functions on SQL databases, if the first argument is a plain value, or has a type for which none of the functions is meant. The user can pass a column, or a parameter of a prepared statement that is declared with the type. The exception is a call for which only one of the functions remains when those are left out that a later release than 8.0 has added to the target or to one of Prisma's own extensions. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)
[^POS-41102]: **POS-41102.** Which function a name means must not depend on which package an application had first, but on whether the name was Prisma's in release 8.0. *Scope:* Calls through `fns` whose first argument is a plain value, on SQL databases. So such a call can change without an error if an application adds an extension with the same name later. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)
[^POS-59886]: **POS-59886.** If a later release of Prisma ORM adds a function or a method with a name that an extension already uses, existing queries must still call the extension's. *Scope:* SQL databases: built-in functions, methods of a field and of the ORM client, and an aggregate of the target if the extension's is an ordinary function. The same applies to a function that the target or one of Prisma's own extensions adds for another type: a call through `fns` whose first argument is a plain value still calls the extension's. The exception are names of the target or of Prisma's own extensions where neither can give way, such as two functions for the same type: the client then refuses to start (POS-40765). *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)

## An extension with its own tables brings a contract and migrations for them

An extension can bring tables of its own. It then has a contract that describes them, and migrations that create them.[^POS-68219] One called `audit`, for example, could record for several of your applications who has changed what. This is the model in its contract:

[^POS-68219]: **POS-68219.** An extension that needs tables in the database must bring a contract of its own that describes them, and the migrations that create them. *Scope:* Extensions whose package installs something in the database. If a service creates the tables, as Supabase does, the extension brings a contract without migrations. An extension that creates nothing has no contract. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](data-contract.md#data-contract)

```prisma
model AuditEvent {
  id     String @id
  actor  String
  action String

  @@map("audit_event")
}
```

The author of the extension plans the migrations for its tables, and you never do.[^POS-73054] `contract emit` copies them into your repository, together with the contract of the extension. So when you update the package, the pull request shows what will change in your database.[^POS-47903] `db migrate` runs the migrations of the extension before yours.[^POS-71322] The database is then signed with both contracts, each separately, and `db verify` checks both[^POS-22407] ([Contract spaces](migrations/contract-spaces.md)). pgvector's package creates nothing in the database by itself, so it has no contract.[^POS-68219]

[^POS-73054]: **POS-73054.** The author of an extension must plan the migrations for its tables, and the application's team never does. *Scope:* Every extension with tables of its own.
[^POS-47903]: **POS-47903.** Copies of an extension's contract and migrations must be kept in the application's repository, so that a pull request shows what will change in the database. *Scope:* Every extension with a contract of its own.
[^POS-71322]: **POS-71322.** The contract spaces of extensions must be changed before that of the application. *Scope:* `db migrate`, `db init` and `db update`, on every target. The schema of the application may refer to what an extension provides.
[^POS-22407]: **POS-22407.** Prisma ORM must run the migrations of an extension and check its tables in the same way as the application's, but keep the contract, the migrations and the signature of each apart. *Scope:* Every extension with a contract of its own. On PostgreSQL and SQLite, one run applies all of them in one transaction, so a failure undoes all. On MySQL, MariaDB and MongoDB, they are completed one after the other.

Your models can refer to those of an extension.[^POS-77934] The one for Supabase, for example, describes the table `auth.users`, in which Supabase keeps the users that it signs in, as the model `AuthUser`. If you move your application to Supabase, a model for the profiles of your users can refer to it:

[^POS-77934]: **POS-77934.** A model of the application may refer to a model in the contract of an extension, like any other relation, with the name of the extension and a colon in front. *Scope:* Every extension with a contract of its own, on SQL databases, such as `supabase:auth.AuthUser`. In TypeScript, the extension exports the model.

```prisma
model Profile {
  id       Uuid   @id @default(sql`gen_random_uuid()`)
  username String
  userId   Uuid   @unique
  user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
}
```

`supabase:` says from which extension the model comes.[^POS-77934] The foreign key is an ordinary one, and the database enforces it.[^POS-47866] If a user is deleted here, the profile goes, too.[^POS-85974] You have to give `userId` the type of the other column yourself, because Prisma ORM doesn't adapt it.[^POS-72454]

[^POS-47866]: **POS-47866.** A relation of the application to a model of an extension must create an ordinary foreign key, which the database enforces. *Scope:* SQL databases, unless the author declines the foreign key with `constraint: false`, as for any other relation.
[^POS-85974]: **POS-85974.** A relation to a model of an extension may have any referential action, such as `onDelete: Cascade`, and Prisma ORM must not warn about it. *Scope:* Foreign keys to tables of an extension.
[^POS-72454]: **POS-72454.** A field that refers to a column of an extension needs a type that fits this column: Prisma ORM doesn't adapt the field's type. *Scope:* Foreign keys to tables of an extension. Whoever writes the model is responsible for it. *Explained in:* [Generated values](types-and-values/generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)

The two contracts stay separate:[^POS-18476]

[^POS-18476]: **POS-18476.** The contracts of the application and of an extension must remain separate. *Scope:* Every extension with a contract of its own.

- **An extension can't refer to your models.** You depend on it, and it doesn't depend on you.[^POS-81661]
- **The ORM client can't load related rows across the two contracts.** `include('user')` on a profile is a type error.[^POS-35705]
- **Each model belongs to one contract.** You can have models of your own in the schema `auth`.[^POS-67152] But if you declared `auth.AuthUser` yourself, Prisma ORM would refuse to load the two contracts.[^POS-76740]

[^POS-81661]: **POS-81661.** An extension must not refer to a model of the application. *Scope:* Every extension with a contract of its own. References lead only from the one that uses something to the one that provides it.
[^POS-35705]: **POS-35705.** The ORM client must refuse to follow a relation to a model of an extension, as a type error and at run time. *Scope:* Every relation of the application to a model in the contract of an extension.
[^POS-67152]: **POS-67152.** Several contracts may have models in the same namespace. *Scope:* The contracts of an application and its extensions, for example in the PostgreSQL schema `auth`.
[^POS-76740]: **POS-76740.** Each model, enum and type must belong to one contract, and Prisma ORM must refuse to load two contracts that declare the same one, and name both. *Scope:* The contracts of an application and its extensions. The refusal comes when the contracts are loaded, and not when a migration runs.

The extension for Supabase brings a contract and no migrations, because Supabase creates and changes its tables itself.[^POS-68219] If one of these tables differs from the contract, `db verify` only warns,[^POS-35131] as long as your own foreign keys are intact[^POS-88267] ([The extension for Supabase](extensions/supabase.md)).

[^POS-35131]: **POS-35131.** A table or an enum type of Supabase that is missing or differs from the extension's contract must only be a warning. *Scope:* `db verify` and `db sign`, for the schemas `auth` and `storage`, because Supabase owns them and changes them. This includes columns, indexes and constraints. What the extension's contract doesn't have there, such as a new table or the application's own policy on `storage.objects`, is reported only with `--strict`, and as a warning. Supabase's other schemas are never reported. The exception is a foreign key of the application to such a table: if the key or its table is gone, both commands fail, unless the application's own table has the control policy `observed`. A missing role is an error, too. *Explained in:* [The extension for Supabase](extensions/supabase.md), [The extension for Supabase: `db verify` warns about changed Supabase tables, and fails on a missing role](extensions/supabase.md#db-verify-warns-about-changed-supabase-tables-and-fails-on-a-missing-role)
[^POS-88267]: **POS-88267.** A foreign key of the application to a table of an extension must be checked with the application's contract, and be an error if the key or the table to which it refers is gone. *Scope:* `db verify` and `db sign`, for example for a foreign key to Supabase's `auth.users`. If the application's own table has the control policy `observed`, it is only a warning, as for any other foreign key. *Explained in:* [The extension for Supabase](extensions/supabase.md#db-verify-warns-about-changed-supabase-tables-and-fails-on-a-missing-role)

## Often, raw SQL, middleware or your own function is enough

You need an extension for a new type or a new kind of index in the contract, for a function that every field of a type has, or for tables that come with a package.[^POS-951495] If you only need a certain piece of SQL in many places, put it into a function in your own code. You state there which type the SQL returns,[^POS-25803] and the rest of your code calls the function.

[^POS-951495]: **POS-951495.** An application needs an extension only for a new type or a new kind of index or database object in the contract, for a function that every field of a type has, or for tables that come with a package. *Scope:* Applications on SQL databases. For a piece of SQL that is needed in many places, a function in the application's own code is enough, for a query with a name a method of its own on the model, and for something that happens with every query, middleware.
[^POS-25803]: **POS-25803.** A query in the query builder may contain a piece of raw SQL, whose author says which type it returns. *Scope:* The query builder for SQL databases. The piece is then used like any other expression. *Explained in:* [Queries](queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#you-can-combine-the-query-builder-and-raw-sql-in-one-query)

| You need | Use |
| --- | --- |
| a function of the database that Prisma ORM doesn't have | [raw SQL](queries/query-builder-and-raw-sql.md), as a whole statement or a piece of a query[^POS-96814] |
| a query that you want to call by a name | a method of your own on the model ([The ORM client](queries/orm-client.md))[^POS-35262] |
| something that happens with every query, such as a log | [middleware](runtime-and-middleware.md)[^POS-91269] |
| something that happens before or after a write, such as a check of its values | your own code, where you call the write; middleware, if it is to happen wherever the write is called[^POS-85715] |
| to hide deleted rows | a function that your queries apply using [`with`](queries/orm-client.md#you-can-share-part-of-a-query-as-a-method-or-function)[^POS-71901] |
| only a column of a type that neither the target nor an extension knows | [`Raw`](types-and-values/choosing-a-type.md).[^POS-38374] You then work with its values in raw SQL[^POS-64506] |
| a type with its functions, a kind of index, a kind of database object such as a view, or tables that come with a package | an extension |
| a library such as Better Auth, which decides itself which tables it needs, and is to store its data through your client | a [library integration](extensions/connecting-another-library.md)[^TRM-923714] |

[^POS-96814]: **POS-96814.** A user may write a statement in raw SQL not only if the query builder can't express it, but also if it is clearer in SQL. *Scope:* Every statement on a SQL database. *Explained in:* [Glossary](../glossary.md#raw-sql), [Principles](../principles.md#high-level-abstractions-must-have-escape-hatches), [Queries](queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql)
[^POS-35262]: **POS-35262.** Prisma 8 must have no `$extends`: behavior is added by middleware, and methods by packages and by an application's own collection classes. *Scope:* Every client.
[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Explained in:* [Glossary](../glossary.md#raw-sql), [Principles](../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Queries](queries.md#every-query-passes-your-middleware-however-you-write-it), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-85715]: **POS-85715.** The core must have no functions that a model calls before or after it is saved, no rules for validating a model, and no soft delete. *Scope:* Prisma 8. An extension or the application can provide them. In place of such functions, an application uses middleware on the lifecycle events, or its own code. It validates its data itself, and hides deleted rows with a function that its queries apply.
[^POS-71901]: **POS-71901.** For soft delete, an application should use a nullable column such as `deletedAt` and a function that hides the deleted rows, which its queries apply with `with`. *Scope:* The ORM client on every database. Prisma ORM has nothing of its own for it. On SQL databases, a middleware that rewrites queries is possible, too. *Explained in:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#put-values-from-outside-into-parameters-when-you-rewrite-a-query)
[^POS-38374]: **POS-38374.** A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column. *Scope:* SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet. *Explained in:* [Glossary](../glossary.md#raw-column), [Principles](../principles.md#high-level-abstractions-must-have-escape-hatches), [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions), [Adding a type](types-and-values/adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)
[^POS-64506]: **POS-64506.** The values of a raw column must be passed through as the driver gives them, with the type `unknown`, and the ORM client must not offer to filter or sort by them. *Scope:* Every column with the type `Raw`. A raw SQL query can filter and sort by it. *Explained in:* [Glossary](../glossary.md#raw-column), [Types and values](types-and-values.md#column-types-come-from-targets-and-extensions), [Adding a type](types-and-values/adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)
[^TRM-923714]: **TRM-923714.** **Library integration** A library integration is a package that lets a library, such as Better Auth, store its data through the client of the application; it is no extension, because it adds nothing to Prisma ORM. *Explained in:* [Glossary](../glossary.md#library-integration)

A library integration is no extension, because it adds nothing to Prisma ORM.[^TRM-923714] The tables that the library needs are described by ordinary models in your own contract, so that your other models can have relations to them.[^POS-15032]

[^POS-15032]: **POS-15032.** A library integration must bring no contract, no models and no migrations of its own: the tables of the library are described by models in the application's contract. *Scope:* Every library integration. The decision is to be looked at again for a library whose tables are the same in every application, and which the application never changes and never queries through its own client. *Explained in:* [Glossary](../glossary.md#library-integration), [Library integrations: Library integrations](extensions/connecting-another-library.md#library-integrations), [Library integrations: The library's models are part of the application's contract](extensions/connecting-another-library.md#the-librarys-models-are-part-of-the-applications-contract)

A single package can do several of these things. One for an audit log, for example, could bring the table as an extension, and middleware that fills it, which you name in the client's list `middleware`.[^POS-14178] For another database, or another way to write queries, see [Adding a database](databases/adding-a-database.md) and [Plans, and new ways to write a query](queries/plans.md).

## Anybody can write an extension, with the same published packages as Prisma

You can write an extension yourself,[^POS-15084] and a small one can stay in your own repository.[^POS-46930] PostgreSQL has a function for the standard deviation, for example, and Prisma ORM hasn't. An extension can add it for every column of numbers, for example as `statsStddev`, beside `sum` and `avg`.[^POS-14722] For a single report, raw SQL would be enough. [Writing an extension](extensions/writing-an-extension.md) shows how it is done.

[^POS-15084]: **POS-15084.** Anybody must be able to write an extension with published packages, the same that Prisma uses for its own. *Scope:* Every interface for extensions. *Explained in:* [Principles](../principles.md#an-open-framework-the-core-team-must-never-be-the-bottleneck)
[^POS-46930]: **POS-46930.** A team may keep an extension in its own repository, without publishing it. *Scope:* Every extension. *Explained in:* [Glossary](../glossary.md#extension), [Publishing an extension](extensions/publishing-an-extension.md#publishing-an-extension)
[^POS-14722]: **POS-14722.** An extension may add an aggregate, and the query builder and the ORM client must then both have it. *Scope:* SQL databases, for example a median. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-target-declares-what-the-aggregates-of-its-database-return)

An extension is built on packages that we publish, the same on which ours are built.[^POS-28688] What is Generally Available in them doesn't break within a major version, apart from a few exceptions that the [versioning policy](../../oss/versioning.md#what-stays-compatible) lists.[^POS-12519] What isn't finished shows this in the version of its package or in its name, as a function `preview_search` would. There is no option that switches it on, because from then on, it would look like any other code.[^POS-73625]

[^POS-28688]: **POS-28688.** Prisma's own extensions must build on the same platform packages as those of others. *Scope:* Every extension except the one for Supabase, which is built on PostgreSQL's facade. Names below Generally Available that are on a list are kept until the next major version for Prisma's own extensions, but not for others.
[^POS-12519]: **POS-12519.** What is Generally Available in Prisma ORM's packages must stay compatible for extensions within a major version. *Scope:* Every extension, apart from the exceptions that the versioning policy lists. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases)
[^POS-73625]: **POS-73625.** What isn't Generally Available yet must show it in the version of its package or in its name, and not by a switch in the core. *Scope:* Every package that is published from Prisma ORM's repository, and everything that such a package exports, such as a function, a method, an option or a type, for example `preview_search`. A member of something that shows a lower level in its name, such as a method of a class `Ea_Session`, has at most that level and needs no level word of its own. An entry point and a capability have the level of their package. A flag, an environment variable and an error code belong to the command or function that uses them. How a command shows its level is decided in the design of the `prisma` tool. The version of a development build, such as `8.4.0-dev.1`, shows no level. For packages that somebody else publishes, it is a recommendation. *Explained in:* [Glossary](../glossary.md#maturity-level)

If you publish your extension, others rely on it in the same way, and it shares their applications with packages that you don't know. [Publishing an extension](extensions/publishing-an-extension.md) says what follows for versions and names. Two of these rules are easier for our own extensions: they may rely on certain unfinished functions that we have promised to keep,[^POS-54583] and if one of them gains a function that another extension already has for the same type, that extension has to rename its own before the application starts again.[^POS-40765]

[^POS-54583]: **POS-54583.** A name below Generally Available on which one of Prisma's own extensions or library integrations relies must be on a list, and stay there and keep working until the next major version, also if that extension or integration stops using it. *Scope:* Names in packages that are Generally Available. The list is `packages/9-public/kept-level-names.json`. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases), [What a published package contains](packages-and-layering/published-packages.md#a-deprecated-name-keeps-working-until-the-next-major-version)
[^POS-40765]: **POS-40765.** If a later release adds a name to the target or to one of Prisma's own extensions where neither it nor the extension's can give way, the client must refuse to start until the extension has renamed its own. *Scope:* SQL databases: two functions for the same type, two functions for lists, or a function without `self`; two aggregates for the same type of input; an aggregate beside a function of this name, except an aggregate of the target beside a function of the extension; and two methods under `using` for the same model. A command that loads the config refuses it, too, except for the methods under `using`. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md), [Publishing an extension: If a later release uses the same name, queries normally call yours](extensions/publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)

Published extensions are on npm, and list the keyword `prisma-orm-extension`,[^POS-89454] so look there before you write one. We run no registry,[^POS-52187] and don't try to foresee every feature that an extension could have.[^POS-53745]

[^POS-89454]: **POS-89454.** Tools must find packages for Prisma ORM by the keyword `prisma-orm-extension`, which each package lists, and not by its name. *Scope:* Packages on npm that somebody other than Prisma publishes, and Prisma's own extensions, database packages and library integrations. A package that brings only a driver for a supported database isn't covered. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#the-keyword-prisma-orm-extension-lets-people-find-an-extension)
[^POS-52187]: **POS-52187.** Prisma must run no registry of extensions. *Scope:* They are published on npm, or kept in a team's own repository. *Explained in:* [Publishing an extension](extensions/publishing-an-extension.md#the-keyword-prisma-orm-extension-lets-people-find-an-extension)
[^POS-53745]: **POS-53745.** Prisma ORM isn't meant to define every feature that an extension could have. *Scope:* Every extension.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Library integrations](extensions/connecting-another-library.md): The design of a library integration, a package that lets a library such as Better Auth store its data through the application's client: the two rules that every such package follows, with their reasons and their price, and who does what. For example: the integration can add missing models to a Prisma schema, but never changes a table. What such a package is, next to an extension, is explained on Extensions.
- [Publishing an extension](extensions/publishing-an-extension.md): What you write into the `package.json` of an extension that others install: how it refers to Prisma ORM's packages, which releases of them it accepts, and which version and name it has. Also what happens if a later release of Prisma ORM brings a function of the same name as yours. For example: if PostgreSQL's support adds one for the same type, an application doesn't start until you have renamed yours. How you write an extension is explained on Writing an extension.
- [The extension for Supabase](extensions/supabase.md): How the extension for Supabase works: the clients for a user, for a visitor and for trusted code on the server, how the user gets onto the connection and off it again, how Supabase's own tables are checked and read, and why no query spans both contracts. For example: a missing role is an error, and a changed Supabase table only a warning. What extensions are in general is explained on Extensions.
- [Writing an extension](extensions/writing-an-extension.md): How you write an extension: what you describe for each thing that it adds, such as an aggregate, a query function, methods on a model, a kind of index, generated values, database objects, tables or a migration operation, what Prisma ORM does with the description, and where you write SQL yourself. For example: an extension describes a new kind of index, but writes no SQL for it. What an extension is for is explained on Extensions, and what others can rely on when you publish it on Publishing an extension.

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

**Other pages**

- [Contract-spaces overhead measurement](../../architecture%20docs/perf/contract-spaces-overhead.md): How much time does an extension with its own contract space add when a database is set up? A single measurement of three functions: about 60 to 80 microseconds for each extension. It didn't measure the whole of `emit` and `db init`, and the script isn't in the repository.
- [Community Generator → Prisma 8 Extension Analysis](../../reference/community-generator-migration-analysis.md): What would the 37 community generators of earlier Prisma versions become in Prisma 8? For each, the study names the need behind it, such as validation, GraphQL or diagrams, and how a library that reads the contract could meet it. It also proposes which authors to approach first. Written when Prisma 8 supported only SQL databases.
- [Framework Integration Analysis for Prisma 8](../../reference/framework-integration-analysis.md): What do frameworks such as Next.js, NestJS and Hono need from Prisma 8? A study from early 2026 on connections in servers, serverless functions and edge runtimes, React Server Components, streaming, and emitting the contract during development, with gaps and an order of priority. Several of the gaps have since been closed.

<!-- recall:end -->
