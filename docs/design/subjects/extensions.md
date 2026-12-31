---
type: Subject Page
title: "Extensions"
description: "How a package adds types, functions, indexes or tables to Prisma ORM, and why an added type works like a built-in one. It follows vector search from the config through the contract and a migration to a query. For example: an extension adds types and functions, and never replaces existing ones. Also when raw SQL, middleware or a function of your own is enough."
x-belongs-to: /design/overview.md
---

# Extensions

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

An *[extension](../glossary.md#extension)* is a package that adds types, functions, indexes or tables to Prisma ORM. You use what it adds in your models and queries like what is built in. Prisma ORM has no vector search built in, for example, and you don't have to wait for us to add it: you install the package `@prisma/orm-extension-pgvector`.

With this extension, an application can show five similar posts beside each post, which is the example on this page. A language model computes an *embedding* from the text of each post, a list of 1,536 numbers. The nearer two embeddings are to each other, the more similar are the posts. PostgreSQL can store such lists and search them if *pgvector* is installed on the server.

An added type can work like a built-in one because PostgreSQL's own types are added in the same way. The *framework*, the part of Prisma ORM that serves every database, contains no column type, no query function and no query language of any of them. Packages describe these: what a type is called in the database, how its values are converted, which SQL a function becomes. From such descriptions, Prisma ORM makes the *[contract](../glossary.md#contract)*, plans migrations and runs queries. It doesn't matter whether a description comes from our package for PostgreSQL or from somebody else's. We build our own with the same tools that everybody has. Prisma's query builder and ORM client, too, are packages that are built on them.

So what can be built as a package isn't built into the core, the small center of the framework, however many applications need it. The core stays small, your application carries only the extensions that it uses, and nobody has to wait for Prisma's core team.

PostgreSQL calls additions to its server *extensions*, too, and pgvector is one of them. On this page, such an addition is always called a PostgreSQL extension.

## An extension is used only if you add it in the config and in the code that creates the client

You name an extension in the config and where you create the client. The config is for the commands, such as `contract emit`:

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

The client is for the queries of your application:

```ts
// src/prisma/db.ts
import pgvector from '@prisma/orm-extension-pgvector/runtime';

export const db = postgres({ contract, url, extensions: [pgvector] });
```

The two files import different parts of the package, so your application doesn't load code that only the commands need. If you write your models in TypeScript, you name the extension there, too. The one for Supabase has a client of its own: you create it with `supabase()` instead of `postgres()`.

Nothing else adds an extension. Prisma ORM doesn't look for installed packages, and a Prisma schema can use what an extension brings, but can't add one. So whoever reads your config and your client knows what is in use. If your models use a type of an extension that the config lacks, `contract emit` stops and names it.

Once your models and queries no longer use an extension, you can take it out again. If it has created tables, the removal alone doesn't delete them, but the next `db update` plans to drop them, with their data, and normally asks you first ([Contract spaces](migrations/contract-spaces.md#after-an-extension-is-removed-db-update-plans-to-drop-its-tables)).

## `contract.json` lists an extension's types and indexes as data, without the extension's code

The contract lists the types and indexes that your models take from an extension as data, and contains no code of the package. Your application needs them from its database like its tables and columns, so they are in `contract.json` in the same way. For the similar posts, you add the embedding and an index to the model:

```prisma
extension vector {}

model Post {
  // … the fields from before
  embedding pgvector.Vector(1536)?

  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "post_embedding")
  @@map("posts")
}
```

- **`extension vector {}`** is about the PostgreSQL extension, which PostgreSQL knows by the name `vector`. With this line, you state that your database must have it. The package can't do this for you. A database can have pgvector only once, and in which schema is for your project to decide. So Prisma ORM refuses a package that declares a PostgreSQL extension. If you forget the line, Prisma ORM doesn't warn you, and on a database without pgvector, the migration fails and is rolled back.
- **`pgvector.Vector(1536)`** is the type from the package, with the length of the list.
- **The index** makes the search fast. `hnsw` is the kind of index, and also comes from the package. `vector_cosine_ops` is a word of pgvector itself. It prepares the index for the cosine distance, by which you are going to search.

`contract emit` checks the options of the index before a database is involved, because the package has described which ones there are. So it tells you if you have misspelled one.

The framework doesn't have to know what a vector is in order to notice that the column or the index is new or has changed. And the same models always give the same contract, as long as the version of the package is the same, because an extension may use neither the network nor the file system nor the database while the contract is made.

When you deploy, `db migrate` and `db verify` go by the files in your repository, and not by what the package says. So what they run and check is what you have reviewed.

## Your own migration brings an extension's types and indexes into the database

`migration plan` writes what the database needs for an extension's types and indexes into your own migration. It compares the new contract with the earlier one, as always, and here writes three operations: enable pgvector in the database, add the column, and create the index. A PostgreSQL extension that you declare is enabled before the columns that use it are created, unless your contract says that something else manages it. These are the same kinds of operations as for a table of your own. You review their SQL and run them with `db migrate` ([Migrations](migrations.md)).

An extension can also add an operation to your migration. On PostgreSQL and SQLite, `migration plan` calls a function of the extension when a column of its type is added, changed or dropped. What the function returns is in the migration that you review. An extension that encrypts values may need this, for example, to register each column that can be searched. Its author can't write a migration for that, because only your models say which columns there are ([Adding a type](types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)).

## Queries call an extension's functions like built-in ones

Every vector field has the function `cosineDistance` as a method, because the package for pgvector has described it. The function computes how far two vectors are from each other. The package says for which type it is, what it returns, and which SQL it becomes. If `embedding` is the vector of the present post, this query finds the posts that are near enough:

```ts
db.orm.public.Post.where((other) => other.embedding.cosineDistance(embedding).lt(0.5))
```

TypeScript checks the argument and knows the result. The function also exists in the query builder. And your middleware sees that it was called, without having to read SQL.

An extension can also add whole methods to a model, which it works out from the model's fields and indexes. `Post` has a vector called `embedding`, so pgvector's package gives it the method `embedding_nearest`. This query finds the five similar posts with it:

```ts
const similar = await db.orm.public.Post
  .where((other) => other.id.neq(post.id))
  .using.embedding_nearest(embedding)
  .limit(5)
  .all();
```

`embedding_nearest` sorts the posts by their distance to the present one. Posts without an embedding come last, or are left out if PostgreSQL uses the index. Such methods are under `using`, so their names can't collide with methods of the ORM client or with your own. If two extensions have the same name there for one model, Prisma ORM refuses the combination.

The package also has a *[codec](../glossary.md#codec)* for its type, the part that converts values between the database and your application. You write and read an embedding as a list of numbers. When you read one, its type is `Vector<1536>`, so TypeScript doesn't let you use it where a vector of another length, or of another package, is expected.

These functions and methods work only on a client to which you have added the extension. TypeScript shows the methods under `using` as soon as one file of your program imports the package, also on other clients.

## An extension adds types and functions, and never replaces existing ones

An extension can't redefine what Prisma ORM or another extension has, because installing it could then change what your existing queries mean. It also can't change the grammar of the Prisma Schema Language. For its own types, it can bring an aggregate that exists already, such as `avg`. A type of an extension always has a prefix, as in `pgvector.Vector`. Types without one, and attributes for models such as `@@map` above, come only from the packages that support the database itself, its *[target](../glossary.md#target)* and its *[family](../glossary.md#family)*.

An extension also can't add a *[capability](../glossary.md#capability)*, a feature that you require of your database or connection. A capability is a fact about these two, and installing a package doesn't change it.

If a built-in function would give wrong results for a new type, the author of the type leaves it out, and offers a function with another name. Encryption, for example, can turn the same text into different bytes each time. A comparison with `eq` would then find no row, and you would get no error. The extension of CipherStash, a service for encryption, therefore called its function `cipherstashEq`. Whoever reads the query sees that this is another comparison.

If two extensions have a function with the same name, the type of the column decides which one is meant. So your query above stays as it is if you add a second extension that also has a function `cosineDistance`, for another type. If both are for the same type, Prisma ORM refuses the combination and names the two packages, when a command loads the config and when the client starts.

Functions can also be called on an object `fns`, which the query builder and the ORM client pass to your callbacks beside the fields `f`. There, the type of the first argument decides:

```ts
fns.cosineDistance(f.embedding, embedding)  // a column comes first: clear
fns.cosineDistance(embedding, f.embedding)  // a list of numbers comes first: clear only while one extension has the function
```

Put the column first. Then such a call always keeps its meaning.

If a plain value comes first and two extensions have the function, the call is refused as ambiguous. In one case, it isn't refused, and a call that you have already written changes its meaning without an error. If you call a function that Prisma ORM or one of our own extensions has gained after release 8.0, and then add another extension that has a function of the same name for another type, your call goes to that one. We accept this because the same rule protects calls to an extension's function: if a later release of ours brings the same name for another type, they go on meaning what they did ([ADR 342](../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)).

## An extension with its own tables brings a contract and migrations for them

An extension can bring tables of its own. It then has a contract that describes them, and migrations that create them. One called `audit`, for example, could record for several of your applications who has changed what. This is the model in its contract:

```prisma
model AuditEvent {
  id     String @id
  actor  String
  action String

  @@map("audit_event")
}
```

The author of the extension plans the migrations for its tables, and you never do. `contract emit` copies them into your repository, together with the contract of the extension. So when you update the package, the pull request shows what will change in your database. `db migrate` runs the migrations of the extension before yours. The database is then signed with both contracts, each separately, and `db verify` checks both ([Contract spaces](migrations/contract-spaces.md)). pgvector's package creates nothing in the database by itself, so it has no contract.

Your models can refer to those of an extension. The one for Supabase, for example, describes the table `auth.users`, in which Supabase keeps the users that it signs in, as the model `AuthUser`. If you move your application to Supabase, a model for the profiles of your users can refer to it:

```prisma
model Profile {
  id       Uuid   @id @default(sql`gen_random_uuid()`)
  username String
  userId   Uuid   @unique
  user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
}
```

`supabase:` says from which extension the model comes. The foreign key is an ordinary one, and the database enforces it. If a user is deleted here, the profile goes, too. You have to give `userId` the type of the other column yourself, because Prisma ORM doesn't adapt it.

The two contracts stay separate:

- **An extension can't refer to your models.** You depend on it, and it doesn't depend on you.
- **The ORM client can't load related rows across the two contracts.** `include('user')` on a profile is a type error.
- **Each model belongs to one contract.** You can have models of your own in the schema `auth`. But if you declared `auth.AuthUser` yourself, Prisma ORM would refuse to load the two contracts.

The extension for Supabase brings a contract and no migrations, because Supabase creates and changes its tables itself. If one of these tables differs from the contract, `db verify` only warns, as long as your own foreign keys are intact ([The extension for Supabase](extensions/supabase.md)).

## For many needs, raw SQL, middleware or a function of your own is enough

You need an extension for a new type or a new kind of index in the contract, for a function that every field of a type has, or for tables that come with a package. If you only need a certain piece of SQL in many places, put it into a function in your own code. You state there which type the SQL returns, and the rest of your code calls the function.

| You need | Use |
| --- | --- |
| a function of the database that Prisma ORM doesn't have | [raw SQL](queries/query-builder-and-raw-sql.md), as a whole statement or a piece of a query |
| a query that you want to call by a name | a method of your own on the model ([The ORM client](queries/orm-client.md)) |
| something that happens with every query, such as a log | [middleware](runtime-and-middleware.md) |
| something that happens before or after a write, such as a check of its values | your own code, where you call the write; middleware, if it is to happen wherever the write is called |
| to hide deleted rows | a function that your queries apply using [`with`](queries/orm-client.md#you-share-a-part-of-a-query-as-a-method-of-its-model-or-as-a-function) |
| only a column of a type that neither the target nor an extension knows | [`Raw`](types-and-values/choosing-a-type.md). You then work with its values in raw SQL |
| a type with its functions, a kind of index, a kind of database object such as a view, or tables that come with a package | an extension |
| a library such as Better Auth, which decides itself which tables it needs, and is to store its data through your client | a [library integration](extensions/connecting-another-library.md) |

A library integration is no extension, because it adds nothing to Prisma ORM. The tables that the library needs are described by ordinary models in your own contract, so that your other models can have relations to them.

A single package can do several of these things. One for an audit log, for example, could bring the table as an extension, and middleware that fills it, which you name in the client's list `middleware`. For another database, or another way to write queries, see [Adding a database](databases/adding-a-database.md) and [Plans, and new ways to write a query](queries/plans.md).

## Anybody can write an extension, with the same published packages as Prisma

You can write an extension yourself, and a small one can stay in your own repository. PostgreSQL has a function for the standard deviation, for example, and Prisma ORM hasn't. An extension can add it for every column of numbers, for example as `statsStddev`, beside `sum` and `avg`. For a single report, raw SQL would be enough. [Writing an extension](extensions/writing-an-extension.md) shows how it is done.

An extension is built on packages that we publish, the same on which ours are built. What is Generally Available in them doesn't break within a major version, apart from a few exceptions that the [versioning policy](../../oss/versioning.md#what-stays-compatible) lists. What isn't finished shows this in the version of its package or in its name, as a function `preview_search` would. There is no option that switches it on, because from then on, it would look like any other code.

If you publish your extension, others rely on it in the same way, and it shares their applications with packages that you don't know. [Publishing an extension](extensions/publishing-an-extension.md) says what follows for versions and names. Two of these rules are easier for our own extensions: they may rely on certain unfinished functions that we have promised to keep, and if one of them gains a function that another extension already has for the same type, that extension has to rename its own before the application starts again.

Published extensions are on npm, and list the keyword `prisma-orm-extension`, so look there before you write one. We run no registry, and don't try to foresee every feature that an extension could have.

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

**Pages that aren't binding**

- [Contract-spaces overhead measurement](../../architecture%20docs/perf/contract-spaces-overhead.md): How much time does an extension with its own contract space add when a database is set up? A single measurement of three functions: about 60 to 80 microseconds for each extension. It didn't measure the whole of `emit` and `db init`, and the script isn't in the repository.
- [Community Generator → Prisma 8 Extension Analysis](../../reference/community-generator-migration-analysis.md): What would the 37 community generators of earlier Prisma versions become in Prisma 8? For each, the study names the need behind it, such as validation, GraphQL or diagrams, and how a library that reads the contract could meet it. It also proposes which authors to approach first. Written when Prisma 8 supported only SQL databases.
- [Framework Integration Analysis for Prisma 8](../../reference/framework-integration-analysis.md): What do frameworks such as Next.js, NestJS and Hono need from Prisma 8? A study from early 2026 on connections in servers, serverless functions and edge runtimes, React Server Components, streaming, and emitting the contract during development, with gaps and an order of priority. Several of the gaps have since been closed.

<!-- recall:end -->
