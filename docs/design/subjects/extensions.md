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
