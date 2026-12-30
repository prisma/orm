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

An extension only adds. It can't replace what Prisma ORM or another extension already has, so an application can use several together.[^POS-37567] It can bring:

- types, kinds of indexes and other database objects for the *contract*, the file that describes the data that the application needs
- functions for queries, and methods for the ORM client
- operations for migrations, and tables of its own
- *codecs*, which convert values between the database and the application, and *middleware*, which observes and changes queries

In a wider sense, the support for each database, the query builders and the ORM client are extensions, too, because they are built on the same public interfaces.[^POS-36793] This page means only what an application adds beyond them. [Databases](databases.md) explains how somebody writes the support for another database, and [Plans, and new ways to write a query](queries/plans.md) how a package adds a query interface. A *library integration* is a related kind of package, and has [a section of its own](#a-library-integration-connects-a-library-such-as-better-auth-to-the-applications-client).

The example is the application from [Queries](queries.md), on PostgreSQL. Its users write posts, and the team wants to show five similar posts beside each post. For this, a language model computes an *embedding* from the text of each post: a list of 1,536 numbers. The more similar two posts are, the smaller is the distance between their embeddings. PostgreSQL can search by this distance only with *pgvector*, an addition to the database server. The package `@prisma/orm-extension-pgvector` is the Prisma ORM extension that lets the application use pgvector in its models and queries.

## A team adds an extension by naming it in the config and in the client

The config, `prisma.config.ts`, is for commands such as `contract emit`, which writes the contract from the team's models. The client runs the application's queries. Both have a list `extensions`:[^POS-14178]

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

This is the normal way, and two kinds of extensions differ from it:

| Extension | In the config | In the application |
| --- | --- | --- |
| Most, such as the one for pgvector | in the list `extensions` | in the client's list `extensions` |
| Middleware, such as Prisma ORM's cache | not named | in the client's list `middleware` |
| The one for Supabase | in the list `extensions` | its own function `supabase()` creates the client, instead of `postgres()` |

In each case, the code of the project names the extension.[^POS-74716] Installing or importing the package doesn't add it, and Prisma ORM doesn't search for packages.[^POS-53372] A Prisma schema can use what an extension adds, but can't add an extension.[^POS-16721] So whoever reads the config and the client sees which extensions are in use ([ADR 104](../../architecture%20docs/adrs/ADR%20104%20-%20PSL%20extension%20namespacing%20&%20syntax.md), [ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)). If the config lacks one that the models use, `contract emit` names it and says what to do.[^POS-38610]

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

In `contract.json`, all this stands as data, without any code of the package.[^POS-50681] So a tool can read and compare contracts without having the package. The commands that emit a contract or plan a migration need it, and so does the application, which builds and runs queries.[^POS-66304] Running migrations and verifying a database [don't](migrations/contract-spaces.md#a-deploy-needs-only-the-repository). With the same version of the package, the same models always give the same contract, because an extension may not use the network, the file system or the database while a contract is emitted.[^POS-29234]

In `extension vector {}`, the word has another meaning than elsewhere on this page. PostgreSQL calls additions to the server extensions, too, and knows pgvector by the name `vector`. The line says that the application's database must have it.[^POS-42494] The team has to write this itself, and Prisma ORM refuses a package that declares it.[^POS-89367] A database can have pgvector only once, and in which schema it belongs is a decision of the project, which the package can't know ([ADR 312](../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity,%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)).

## `migration plan` writes the migration for an extension's types and indexes

`migration plan` compares the old contract with the new one, and writes a migration with three operations: enable pgvector in the database, add the column, and create the index. They stand in the migration as finished SQL, which the team reviews ([Migrations](migrations.md)).[^POS-85582] All three are ordinary operations for PostgreSQL.

An extension can also bring operations of its own, for what the ordinary ones can't express.[^POS-39643] They follow the same rules: they have checks for before and after, and stand in the migration as SQL.[^POS-25151] Any migration can contain them, also those of the application ([ADR 116](../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).

Some extensions have work to do for each single column of their type. Suppose that an extension for encrypted values keeps a list of the columns that can be searched, in a table in the database. When the application gets such a column, somebody has to insert a row into this list. The extension can't do that in a migration of its own, because it doesn't know the application's models. So Prisma ORM calls a function of the extension while it plans a migration, whenever a column of its type is added, dropped or altered.[^POS-77863] The function returns the operations, and these become part of the application's migration, where the team reviews them.[^POS-49963] The function can't look into the database ([ADR 213](../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)).[^POS-36897]

An extension can even offer a service that tries out a migration before the deploy. Prisma ORM hands the migration to it and shows the result ([ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).[^POS-22343]

## An extension can add query functions such as `cosineDistance`, and methods of the ORM client

Once the extension is added, each field of the type `pgvector.Vector` has functions such as `cosineDistance`, which computes the distance between two embeddings.[^POS-47442][^POS-68402] In the ORM client, it is a method of the field: the filter `(other) => other.embedding.cosineDistance(embedding).lt(0.5)` finds the posts within a certain distance. In the query builder, it is called as `fns.cosineDistance(…)`, like the built-in functions there. TypeScript checks the arguments and knows the type of the result.[^POS-47442]

The author of an extension writes such a function in TypeScript, and says for which type it is meant. When a query calls it, it computes nothing. It adds a node to the query's *plan*, the value that describes the statement, and says how this node is written in SQL.[^POS-89003] So the plan shows that the function is used, and middleware can see this without parsing SQL ([ADR 113](../../architecture%20docs/adrs/ADR%20113%20-%20Extension%20function%20&%20operator%20registry.md), [ADR 206](../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)).[^POS-98287] An extension can add aggregates in a similar way, for example a median ([ADR 347](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-14722]

An extension can also add whole methods to the ORM client, and work them out from each model.[^POS-51602] `Post` has a field `embedding` of the type `pgvector.Vector`, so the package offers a method `embedding_nearest` for posts. With it, the team finds the similar posts. `embedding` is the one of the present post:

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

Middleware is code that the runtime calls for each query. It can log the query, change it, or answer it itself. It runs in the order in which the team lists it ([Runtime and middleware](runtime-and-middleware.md)):[^POS-41868]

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

## An extension's tables have their own contract, and the application's models can refer to them

An extension that needs tables in the database brings a contract of its own that describes them, and the migrations that create them.[^POS-68219] For example, an extension `audit` can bring a table `audit_event`. The author plans these migrations, and the application's team never does.[^POS-73054] Prisma ORM runs them, and checks the tables, in the same way as the application's, but separately from them.[^POS-22407] Copies of the extension's contract and migrations are kept in the application's repository.[^POS-47903] So when the team updates the package, the pull request shows what will change in the database ([Contract spaces](migrations/contract-spaces.md), [ADR 212](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). An extension that creates nothing in the database, such as the one for pgvector, has no contract of its own.[^POS-68219]

The tables can also belong to a service. Suppose that the team moves its database to Supabase, and lets Supabase sign its users in. Supabase creates a table for these users, `auth.users`, and changes it when it needs to. So the extension for Supabase brings a contract that describes this table, as the model `auth.AuthUser`, but no migrations.[^POS-68219] If the table differs from the contract, `db verify` only warns, as long as the application's own foreign keys to it are intact.[^POS-35131]

A model of the application can now refer to `AuthUser`:[^POS-77934]

```prisma
model Profile {
  id       Uuid   @id @default(sql`gen_random_uuid()`)
  username String
  userId   Uuid   @unique
  user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
}
```

This is written like any other relation, with the name of the extension and a colon in front. The dot only separates the namespace `auth` from the model. The migration creates an ordinary foreign key, which the database enforces.[^POS-47866] `userId` has to have the type of the column to which it refers, here `Uuid`.[^POS-72454] `onDelete: Cascade` lets the database delete a profile when Supabase deletes the user. Prisma ORM doesn't warn about this, because the team has written it on purpose.[^POS-85974]

The two contracts remain separate ([ADR 226](../../architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)):[^POS-18476]

- **An extension can't refer to a model of the application.**[^POS-81661] References lead only from the one that uses something to the one that provides it.
- **The ORM client can't follow a relation to a model of an extension.** To load a profile's `AuthUser` by `include` is a type error, and is refused at run time as well.[^POS-35705] The relation is there for the foreign key.
- **Each model, enum and type belongs to one contract.**[^POS-76740] Several contracts can have models in the same *namespace*, on PostgreSQL a schema, such as `auth`.[^POS-67152] But if the application also declared a model `auth.AuthUser`, Prisma ORM would refuse to load the contracts, and name both. So the conflict shows while the models are written, and not when a migration runs.

## On Supabase, the application chooses a role before it can query

On Supabase, the database itself can decide which rows somebody may see, by *row-level security*. The team turns this on for `Profile` with `@@rls` and writes a policy that a user may read only their own profile. To apply the policy, the database has to know which user it is, and the *role* in which a query runs, such as that of all users who have signed in. This role also needs to have been granted access to the table.

What `supabase()` creates therefore has no methods for queries.[^POS-83060] The application first says for whom it wants to query, and gets a client for this: `asUser` with the token of a user who has signed in, `asAnon` for a visitor who hasn't, or `asServiceRole` for trusted code on the server.[^POS-83060]

```ts
const userDb = await db.asUser(jwt);
const mine = await userDb.orm.public.Profile.select('id', 'username').all();
```

The query names no user, and still returns only their own profile.

The extension sets the role and the user on the database connection, before a query runs on it.[^POS-31955] If each query had to bring them along, one that lacked them would be enough to get rows that the user must not see, without any error. This could easily happen: a call of the ORM client can send several statements. So a client for a user never gives out a connection on which the user isn't set.[^POS-81174] No middleware can prevent this or undo it, because it happens below middleware ([ADR 230](../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-82572]

A middleware that answers a query itself is another matter: the query doesn't reach the database then, and no policy is applied. Prisma ORM's cache therefore leaves out queries on a connection that is *held* for certain work, because it can have a role that decides which rows are returned.[^POS-91226] The connection of a client for a user is held in this way until the query has ended ([ADR 271](../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)). [Supabase](extensions/supabase.md) says more, also about Supabase's own tables.

## A library integration connects a library such as Better Auth to the application's client

Better Auth is a library that signs users in. It needs tables, but leaves it to the application how to store its data. The package `@prisma/orm-better-auth` connects it to the application's client:

```ts
export const auth = betterAuth({
  database: prismaAdapter(db),
  emailAndPassword: { enabled: true },
});
```

This is no extension, because it adds nothing to Prisma ORM and uses only what is there.[^POS-55046] The tables for Better Auth's users and sessions are described by ordinary models in the application's contract.[^POS-15032] The integration compares the contract with what the library needs, says what is missing, and adds the missing models if the developer asks for it.[^POS-17966][^POS-16727] It never changes a table.[^POS-78727] The team does that with a migration or `db update`, as for its own models.

It brings no contract of its own, for four reasons ([ADR 328](../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)):[^POS-15032]

- It works through the application's client, and this client reaches only the application's contract.
- Which tables the library needs depends on how the application has configured it, so no contract in a package would fit.
- The application's own models can have ordinary relations to those of the library. A query can then load a user together with their posts.
- The library's tables change in the same migrations as the application's, and are reviewed in the same way.

[Library integrations](extensions/connecting-another-library.md) says more.

## An extension can't replace an existing type or function

If an extension could redefine a type or a function, adding a package could change what existing queries mean. So an extension can only add names.[^POS-37567] It can't change the grammar of the Prisma Schema Language either.[^POS-87871]

If two extensions bring a function with the same name for the same type, Prisma ORM doesn't choose one.[^POS-43473] It refuses the combination when a command loads the config and when the client starts, and the error names both. If a later release of Prisma ORM adds a name that an extension uses, there are [other rules](extensions/writing-an-extension.md#prisma-orm-never-silently-replaces-an-extensions-function-with-its-own).

Most names can't collide. The name of the extension stands before its types, as in `pgvector.Vector`.[^POS-98244] And two extensions can have a function with the same name if it is for different types.[^POS-79717] If another package brings a `cosineDistance` for a type of its own, the type of the field decides which one is meant, or in `fns` that of the first argument. If this is a plain value, such as a list of numbers, the call can be refused as ambiguous ([ADR 342](../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)).[^POS-19707]

Sometimes a built-in function would be wrong for a new type. Encryption, for example, can turn the same text into different bytes each time. The SQL operator `=` would then find two equal values different, and a query would return no rows, without an error. The extension therefore doesn't declare that its type can be compared in this way, and the type has [neither `eq` nor `neq`](types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type).[^POS-73524] Instead, it offers a function under a name of its own, such as `cipherstashEq`.[^POS-91819] So whoever reads the query sees that this is another comparison ([ADR 214](../../architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md)).

An extension also declares no *capabilities*.[^POS-58086] A capability says what a database or a connection can do, and an extension doesn't change that. What it brings is there as soon as the extension is added ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md), [Capabilities](databases/capabilities.md)).

## Anybody can write an extension with the interfaces that Prisma uses for its own

The interfaces are published as npm packages ([Principles](../principles.md)).[^POS-15084] So a company can support its product in Prisma ORM by itself, and a team can write an extension only for its own use, in its own repository.[^POS-46930]

Suppose that the team wants to know how much the views of its posts vary. Prisma ORM has no function for the standard deviation, but PostgreSQL has. So the team writes a small extension that adds the aggregate `stddev`, and names it in the same two lists. [Writing an extension](extensions/writing-an-extension.md) shows its code.

An extension can rely on what is Generally Available in Prisma ORM's packages: it stays compatible within a major version, apart from a few exceptions that the [versioning policy](../../oss/versioning.md#what-stays-compatible) lists.[^POS-12519] What isn't ready for this shows it in the version of its package, or in the name of the function, as in `preview_search`, and not by a switch in the core ([ADR 330](../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).[^POS-73625] In turn, an extension owes its users a stable interface. It follows semantic versioning, says with [which versions of Prisma ORM's packages](../../oss/versioning.md#for-extension-authors) it works, and offers another way before it removes something.[^POS-43034]

Prisma ORM doesn't aim to define every feature that an extension could have, and runs no registry of extensions.[^POS-52187][^POS-53745] They are published on npm, and tools find them by the keyword `prisma-orm-extension` ([ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).[^POS-89454]
