---
type: Subject Page
title: "Writing an extension"
description: "How you write an extension: what you describe for each thing that it adds, such as an aggregate, a query function, methods on a model, a kind of index, generated values, database objects, tables or a migration operation, what Prisma ORM does with the description, and where you write SQL yourself. For example: an extension describes a new kind of index, but writes no SQL for it. What an extension is for is explained on Extensions, and what others can rely on when you publish it on Publishing an extension."
x-belongs-to: /design/subjects/extensions.md
x-presents: [POS-87554]
---

# Writing an extension

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

To write an extension, you describe to Prisma ORM what it adds: what a type or a function is called, which values it takes, what it returns. Prisma ORM then decides when and where this is used. It checks the arguments, puts a function into queries, plans migrations and compares contracts, in the same way for every extension.[^POS-322614]

[^POS-322614]: **POS-322614.** An extension must describe what it adds, and Prisma ORM decides when and where the description is used. *Scope:* Every type, function, kind of index and other thing that a target or an extension adds, in the same way for each. A description can contain functions, such as the one that returns the SQL of a query function, which Prisma ORM calls when it needs them. Middleware isn't described. *Explained in:* [Extensions](../extensions.md#extensions)

Some descriptions contain functions of yours, which Prisma ORM calls when it needs them.[^POS-322614] For a query function, for example, you supply the piece of SQL that it becomes.[^POS-89003]

[^POS-89003]: **POS-89003.** A query function of an extension must compute nothing when it is called, but add a node to the query's plan and say how this node is written in SQL. *Scope:* Every query function that an extension brings for SQL databases.

Whether you need an extension at all, or only raw SQL or a function of your own, is on [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough). What you have to describe depends on what you want to add:

| You want to add | You describe | For | Explained |
| --- | --- | --- | --- |
| an aggregate, such as a standard deviation | its name, input and result, and its SQL[^POS-84943] | SQL databases | [below](#an-aggregate-is-described-by-its-name-its-input-and-its-result) |
| a query function | a TypeScript function that returns SQL[^POS-89003] | SQL databases | [below](#a-query-function-returns-a-piece-of-sql-that-you-write) |
| methods on a model | a function that gets a model and returns its methods[^POS-51602] | SQL databases | [below](#an-extension-can-add-methods-to-each-model) |
| a kind of index | its name, and a check of its options[^POS-36417] | PostgreSQL | [below](#you-describe-a-kind-of-index-by-its-name-and-options) |
| a function that generates values | for which codecs it can be used, and the code for each[^POS-54379] | every database | [below](#you-name-the-types-for-which-your-function-generates-values) |
| a kind of database object | a class, a function, and a block for the Prisma schema[^POS-98158] | SQL databases | [below](#an-extension-can-add-new-kinds-of-database-objects-to-the-contract) |
| tables | a contract and migrations[^POS-68219] | every database | [below](#an-extension-with-tables-has-its-own-contract-and-migrations) |
| a change to a database that the ordinary operations can't make | an operation with its checks[^POS-28812] | every database | [below](#an-extension-can-bring-an-operation-that-any-migration-may-contain) |
| a column type | a data type, codecs and a name[^POS-44741] | every database | [Adding a type](../types-and-values/adding-a-type.md) |
| work for each column of your type in a migration | a function of the codec[^POS-77863] | PostgreSQL and SQLite | [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-operations-to-a-migration) |
| something that happens with every query | a middleware, which has no descriptor.[^POS-31117] The same package can bring it[^POS-641331] | every database | [Writing a middleware](../runtime-and-middleware/writing-middleware.md) |
| settings on the connection[^POS-13064] | a runtime that extends that of the database[^POS-34478] | SQL databases | [Extending the runtime](../runtime-and-middleware/extending.md) |
| support for a whole database | a *target*[^POS-80792] | any database | [Adding a database](../databases/adding-a-database.md) |
| a service that tries out migrations before a deploy | the service, to which Prisma ORM hands the migration. Prisma ORM has none itself[^POS-26841] | every database | [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md) |
| suggestions for the project | an *advisor*, which looks at the state of the project.[^POS-76787] It blocks nothing unless the team wants that[^POS-90066] | every database | [ADR 101](../../../architecture%20docs/adrs/ADR%20101%20-%20Advisors%20Framework.md) |

[^POS-84943]: **POS-84943.** An extension must state for an aggregate its name, which input it accepts, the codec of its result, and whether the result can be `null`, and Prisma ORM must not guess any of these. *Scope:* Every aggregate that an extension adds, because the database often returns another type than that of the column. The input can be one type, every type with a certain trait, any, or none. The codec of the result can be a certain one or that of the input, as for `min`.
[^POS-51602]: **POS-51602.** The methods that a package works out from each model for the ORM client must stand under `using`. *Scope:* Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`. *Explained in:* [Extensions](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [The ORM client](../queries/orm-client.md#you-can-share-part-of-a-query-as-a-method-or-function)
[^POS-36417]: **POS-36417.** The name of an index type that an extension adds must be that of an access method of PostgreSQL. *Scope:* PostgreSQL, such as `hnsw`. Only the PostgreSQL target can add a kind of index that is called otherwise.
[^POS-54379]: **POS-54379.** An extension must say for which codecs a function that generates values can be used, and which generator it has for each. *Scope:* Every such function, so that `now()` can give a date in one form for one column and in another form for the next.
[^POS-98158]: **POS-98158.** An extension may add new kinds of database objects to the contract, with a block of its own in the Prisma schema. *Scope:* Every extension for a SQL database, for example for materialized views. *Explained in:* [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)
[^POS-68219]: **POS-68219.** An extension that needs tables in the database must bring a contract of its own that describes them, and the migrations that create them. *Scope:* Extensions whose package installs something in the database. If a service creates the tables, as Supabase does, the extension brings a contract without migrations. An extension that creates nothing has no contract. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](../data-contract.md#data-contract), [Extensions](../extensions.md#an-extension-with-its-own-tables-brings-a-contract-and-migrations-for-them), [Migrations](../migrations.md#an-extension-of-prisma-orm-can-bring-its-own-contract-and-migrations), [Contract spaces: The application and each extension with tables have their own contract space](../migrations/contract-spaces.md#the-application-and-each-extension-with-tables-have-their-own-contract-space), [Contract spaces: No table belongs to two contract spaces](../migrations/contract-spaces.md#no-table-belongs-to-two-contract-spaces)
[^POS-28812]: **POS-28812.** A migration may contain operations that an extension brings, under the same rules as all others. *Scope:* Every migration, the application's included, and every extension. The operations have a class and are written to `ops.json`. They have checks before and after, with the same exceptions as other operations: where the effect can't be checked reliably, the check afterwards can be weaker or missing, and a change of data whose author leaves out the query `check` has no checks at all. *Explained in:* [Extensions](../extensions.md#your-own-migrations-add-an-extensions-types-and-indexes)
[^POS-44741]: **POS-44741.** A target or an extension must describe a type only once, for all parts of Prisma ORM. *Scope:* Every type: the data type, its codecs, its name for the source, and its tag if it needs one. *Explained in:* [Adding a type](../types-and-values/adding-a-type.md#an-extension-describes-a-type-once-for-all-parts-of-prisma-orm)
[^POS-77863]: **POS-77863.** Prisma ORM must call a function of an extension while it plans a migration whenever a column of the extension's type is added, dropped or altered. *Scope:* PostgreSQL and SQLite, for codecs that have the function `onFieldEvent`, in the application's contract. It isn't called if only the codec of a column changes. *Explained in:* [Extensions](../extensions.md#your-own-migrations-add-an-extensions-types-and-indexes), [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-operations-to-a-migration)
[^POS-31117]: **POS-31117.** The package of an extension must export its descriptor for the commands at `/control` and the one for the client at `/runtime`. *Scope:* Most extensions that are packages of their own. If a team keeps an extension in the application's code, the config and the client import the descriptors from there. Middleware has no descriptor. The extension for Supabase has no `/control`, the config names its `/pack`, and its `/runtime` has the function `supabase()`.
[^POS-641331]: **POS-641331.** One package may bring both an extension and middleware. *Scope:* Every package, for example one for an audit log, which brings the table as an extension and the middleware that fills it. The team names the middleware in the client's list `middleware`, apart from the extension (POS-14178).
[^POS-13064]: **POS-13064.** What an extension sets on a connection for queries, such as a role and the claims, must belong to the connection, and not to the single call. *Scope:* Extensions that extend the runtime of a SQL database, such as the one for Supabase, because a call that reaches the connection in another way would lack it. The ORM client, for example, takes connections by itself, and can send several statements for one call. *Explained in:* [The extension for Supabase](supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)
[^POS-34478]: **POS-34478.** The class of the runtime for PostgreSQL must be exported, but only so that an extension in another package can extend it, and never to be used as a type. *Scope:* PostgreSQL. The extension for Supabase extends it. *Explained in:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#a-service-exports-its-interface-and-keeps-its-class-private), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)
[^POS-80792]: **POS-80792.** A target that somebody else writes must implement the same interfaces as those that Prisma maintains, and stand in packages of its own. *Scope:* Every target, so that anyone can add one. *Explained in:* [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a database](../databases/adding-a-database.md#adding-a-database)
[^POS-26841]: **POS-26841.** A preflight service, which evaluates before a deploy whether a migration would fail, must come from a target, an extension or another general way to extend Prisma ORM, as an optional capability through which Prisma ORM hands it the migration and shows its result. *Scope:* Every preflight service, also the one of the Prisma platform, which gets no more access than any other extension. Prisma ORM has none itself. *Explained in:* [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
[^POS-76787]: **POS-76787.** An extension may bring advisors, which look at the state of the project and suggest improvements for what the extension adds. *Scope:* Every extension.
[^POS-90066]: **POS-90066.** An advisor must block nothing unless the team has chosen that. *Scope:* Every advisor, also those of extensions.

## An extension lists what it adds in two descriptors

A *[descriptor](../../glossary.md#descriptor)* is the object in which your extension lists what it adds.[^TRM-926400] There are usually two, because the commands and the application need different things from it.[^POS-31117] This extension adds the standard deviation, for an application that wants to know how much the views of its posts vary:

[^TRM-926400]: **TRM-926400.** **Descriptor** A descriptor is an object that never changes and that says what a part is and what it contributes, so that parts can be put together without running anything. *Explained in:* [Glossary](../../glossary.md#descriptor)

```ts
import type { SqlControlExtensionDescriptor } from '@prisma/orm-family-sql/family/control';
import type { SqlAggregateDescriptor } from '@prisma/orm-family-sql/relational-core/aggregate-descriptor-registry';
import { CastExpr, FunctionCallExpr } from '@prisma/orm-family-sql/relational-core/ast';
import type { SqlRuntimeExtensionDescriptor } from '@prisma/orm-family-sql/runtime';

const standardDeviation: SqlAggregateDescriptor = {
  operation: 'statsStddev',
  input: { kind: 'trait', trait: 'numeric' },
  output: { kind: 'codec', codecId: 'pg/numeric@1' },
  nullable: true,
  lower: ({ expr }) =>
    CastExpr.as(FunctionCallExpr.of('stddev_samp', expr === undefined ? [] : [expr]), 'numeric'),
};

// for `extensions` in prisma.config.ts
export const statsControl: SqlControlExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'stats',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  types: { aggregateDescriptors: [standardDeviation] },
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

// for `extensions` of the client
export const statsRuntime: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'stats',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  types: { aggregateDescriptors: [standardDeviation] },
  codecs: () => [],
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};
```

This is the whole extension, and it can stay in a file of your application.[^POS-46930] Take the lines with `create` and `codecs` over as they are. You name the first descriptor in the config, run `contract emit`, and name the second when you create the client[^POS-14178] ([Extensions](../extensions.md#you-add-an-extension-in-the-config-and-in-the-client)). A query then calls the aggregate beside the built-in ones:[^POS-14722]

[^POS-46930]: **POS-46930.** A team may keep an extension in its own repository, without publishing it. *Scope:* Every extension. *Explained in:* [Glossary](../../glossary.md#extension), [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Publishing an extension](publishing-an-extension.md#publishing-an-extension)
[^POS-14178]: **POS-14178.** A team has to name an extension both in the config, for the commands, and in the client, for the queries. *Scope:* Most extensions, such as the one for pgvector. Middleware is named only in the client's list `middleware`. The extension for Supabase is named in the config, and in the application its own function `supabase()` creates the client. A contract in TypeScript names the extension, too. *Explained in:* [Extensions: You add an extension in the config and in the client](../extensions.md#you-add-an-extension-in-the-config-and-in-the-client), [Extensions: Often, raw SQL, middleware or your own function is enough](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)
[^POS-14722]: **POS-14722.** An extension may add an aggregate, and the query builder and the ORM client must then both have it. *Scope:* SQL databases, for example a median. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [The query builder and raw SQL](../queries/query-builder-and-raw-sql.md#each-target-declares-what-the-aggregates-of-its-database-return)

```ts
const spread = await db.orm.public.Post.aggregate((aggregate) => ({
  meanViews: aggregate.avg('viewCount'),
  viewSpread: aggregate.statsStddev('viewCount'),
}));
```

Both descriptors contain the aggregate. From the first, `contract emit` writes the types, so TypeScript knows `statsStddev`. From the second, the client learns how to write it in SQL. If only the first had it, TypeScript would offer a function that the client doesn't have.[^POS-38120]

[^POS-38120]: **POS-38120.** An extension must bring an aggregate in both descriptors, because `contract emit` takes the types from the one and the client the function from the other. *Scope:* Every aggregate of an extension. If only the first had it, TypeScript would offer a function that the client doesn't have.

Each kind of thing has its own field in the descriptors, and not every kind is needed in both:

| Kind of thing | Descriptor for the commands | Descriptor for the client |
| --- | --- | --- |
| aggregate | `types.aggregateDescriptors` | `types.aggregateDescriptors`[^POS-38120] |
| query function | `queryOperations`, and `types.queryOperationTypes`, which names the module with its types[^POS-919442] | `queryOperations` |
| methods on a model | | `collectionMethods`, and their types in `CollectionMethodRegistry` (see [below](#an-extension-can-add-methods-to-each-model)) |
| kind of index | `indexTypes` | |
| function that generates values | `generatorFunctions`, and `controlMutationDefaults` with `generatorDescriptors`, which registers the id of the generator | `mutationDefaultGenerators`, with the code that makes the value[^POS-947490] |
| kind of database object | `authoring.entityTypes` and `authoring.pslBlockDescriptors` | |
| tables | `contractSpace`[^POS-241836] | |

[^POS-919442]: **POS-919442.** An extension must bring a query function in both descriptors. *Scope:* Every query function of an extension, in the field `queryOperations`. The descriptor for the commands also names the module with the types of the functions, in `types.queryOperationTypes`.
[^POS-947490]: **POS-947490.** An extension must bring a function that generates values in both descriptors: its ID in the one for the commands, and the code that makes the value in the one for the client. *Scope:* Every such function of an extension. The fields for the commands are `generatorFunctions` and, for the ID, `controlMutationDefaults` with `generatorDescriptors`. The one for the client is `mutationDefaultGenerators`.
[^POS-241836]: **POS-241836.** An extension must bring methods on a model only in the descriptor for the client, and a kind of index, a kind of database object and tables only in the one for the commands. *Scope:* Every extension. For the client, the field is `collectionMethods`, with the types in `CollectionMethodRegistry`. For the commands, they are `indexTypes` for a kind of index, `authoring.entityTypes` and `authoring.pslBlockDescriptors` for a kind of database object, and `contractSpace` for tables.

An operation for a migration has no field here, and this page doesn't say how it gets into a migration.

Complete examples are the package for [pgvector](../../../../packages/3-extensions/pgvector/src), and for tables [`audit`](../../../../examples/multi-extension-monorepo/packages/audit).

If your extension is a package, each descriptor has an entry point of its own, `/control` and `/runtime`.[^POS-31117] So an application doesn't load code that only the commands need.[^POS-35616] If models can also be written in TypeScript with it, a third entry point, `/pack`, has what they need.[^POS-81858]

[^POS-35616]: **POS-35616.** An application must not load the code of an extension's package that only the commands use. *Scope:* Every extension that is a package of its own, through separate entry points. An extension that a team keeps in the application's code can have both descriptors in one file. *Explained in:* [Extensions](../extensions.md#you-add-an-extension-in-the-config-and-in-the-client)
[^POS-81858]: **POS-81858.** What a contract in TypeScript needs to name an extension must be at the entry point `/pack`, without any code for the client. *Scope:* Every extension with which contracts can be written in TypeScript. Helpers for single columns can be at `/column-types`, such as `arktypeJson`, and the models of an extension with a contract of its own at `/contract`, such as `AuthUser`.

A descriptor names the database for which it is made, and the *[family](../../glossary.md#family)* to which this belongs, here the SQL databases. So it is a type error to use an extension for PostgreSQL with MySQL.[^POS-46710]

[^POS-46710]: **POS-46710.** The descriptor of an extension must name the family and the target for which it is made, and using it with another one must be a type error. *Scope:* Every extension, for example one for PostgreSQL with MySQL.

## An aggregate is described by its name, its input and its result

An aggregate computes one value from many, and you state everything about it that Prisma ORM has to know.[^POS-84943] In the example, these are the lines of `standardDeviation`:

- **`operation`** is the name.
- **`input`** says which columns it accepts. The *trait* `numeric` stands for all types with which one can calculate.
- **`output`** names the *[codec](../../glossary.md#codec)* of the result, the part that converts it for the application. So you decide here what the application gets: `pg/numeric@1` gives text with every digit, while `avg` in the same query gives a `number`.
- **`nullable`** says whether the result can be `null`.[^POS-84943] PostgreSQL returns `null` for fewer than two rows. If the result of an aggregate can't be `null`, you also give the value for an empty result, such as zero for a count.[^POS-87586]
- **`lower`** returns the SQL.[^POS-32030] The cast is needed because `stddev_samp` returns another type for a column of floating-point numbers than for the others.

[^POS-87586]: **POS-87586.** An aggregate whose result can't be `null` must declare the value for an empty result. *Scope:* Every aggregate that an extension adds, such as zero for a count.
[^POS-32030]: **POS-32030.** An extension must bring a function that builds the SQL expression of an aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max`, and Prisma ORM must refuse the aggregate without it. *Scope:* Every such aggregate on SQL databases. For the five names, the function is optional.

Prisma ORM guesses none of this, because a database often returns another type than that of the column.[^POS-84943]

An aggregate with a name of its own can be used only in what a query returns, and not to filter or sort. The five common names, `count`, `sum`, `avg`, `min` and `max`, are the exception.[^POS-72004] You can bring one of these for types of your own, as pgvector's package brings `avg` for vectors.[^POS-37567] The [aggregate descriptor guide](../../../reference/aggregate-descriptor-guide.md) has the details.

[^POS-72004]: **POS-72004.** An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort in the database. *Scope:* Every aggregate on SQL databases, of an extension, such as `stddev`, and of a target, such as `countBigInt`. An aggregate with one of the five names can be used there also if a function builds its expression.
[^POS-37567]: **POS-37567.** An extension must not replace anything that Prisma ORM or another extension already has. *Scope:* Every extension, because adding a package could otherwise change what existing queries mean. An extension can add new names. It can also bring an existing aggregate or generator function for its own types, as the one for pgvector brings `avg` and `sum` for vectors. Two extensions may have a query function of the same name for different types. The name of a query function that a SQL target has in release 8.0 is refused for every type. A built-in function, or a method of a field or of the ORM client, that Prisma ORM has added after release 8.0 isn't protected in this way: if an extension uses its name, the extension's is called. *Explained in:* [Extensions](../extensions.md), [Extensions: An extension adds types and functions, and never replaces existing ones](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Publishing an extension](publishing-an-extension.md#begin-a-functions-name-with-the-name-of-your-extension)

## A query function returns a piece of SQL that you write

You write a query function in TypeScript. When a query calls it, it computes nothing, but returns a part of the query, with the type of the result and a template for the SQL.[^POS-89003] You are responsible for this template.[^POS-686356] This function of pgvector's package computes the *norm* of a vector, its length in space. First comes its type, and then the function itself:

[^POS-686356]: **POS-686356.** The author of an extension has to make sure that the SQL in the template of a query function is right. *Scope:* Every query function that an extension adds for SQL databases. The SQL of an index, by contrast, Prisma ORM writes itself (POS-87554).

```ts
type VectorNorm<CT extends CodecTypesBase> = {
  readonly self: { readonly codecId: 'pg/vector@1' };
  readonly impl: {
    (self: CodecExpression<'pg/vector@1', false, CT>): Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
    (self: CodecExpression<'pg/vector@1', boolean, CT>): Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
  };
};

vectorNorm: {
  self: { codecId: 'pg/vector@1' },
  impl: (self) =>
    buildOperation({
      method: 'vectorNorm',
      args: [toExpr(self, { codecId: 'pg/vector@1' })],
      returns: returnsNullOnNullInput('pg/float8@1', [self]),
      lowering: { targetFamily: 'sql', template: 'vector_norm({{self}})' },
    }),
}
```

The signature of the function is what users see, and the only description of its arguments. TypeScript compares the function with it, but doesn't check whether the forms for `null` are complete.[^POS-33972] The signature also says when the result can be `null`: here, the first form is for a vector that can't be `null`, and the second for all others. These two have to come last, in this order and one directly after the other. For this, the function has such overloads, at most four, and no type parameters of its own, because the ORM client loses these[^POS-29556] ([ADR 206](../../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)).

[^POS-33972]: **POS-33972.** The signature of a query function in TypeScript must be the only description of its arguments: no second one stands beside it. *Scope:* Every query function that a target or an extension adds on SQL databases, so that the types and the code can't describe different arguments. Its name and the hint `self` are given separately. Whether the overloads for `null` are complete isn't checked by the compiler.
[^POS-29556]: **POS-29556.** The signature of a query function must say when its result can be `null`. *Scope:* Every query function that a target or an extension adds on SQL databases. If the result is `null` only when an argument is, the last two overloads have the same codec: first the one for arguments that can't be `null`, and directly after it, as the last, the one for all others. Other overloads can stand before them, but the ORM client keeps only the last four. It also loses type parameters, so the signature uses overloads instead. The exception are the numeric operations of the targets, whose signatures the ORM client rebuilds. If the result can be `null` even when no argument is, one signature is enough. If it depends on something else, such as whether a text search covers a single column that can be `null`, the overloads tell these cases apart.

`self` says on which fields the function is a method: on those of one codec, as here, on all whose codec has a certain trait, or on fields that contain lists. Without `self`, it can be called only as `fns.vectorNorm(…)`.[^POS-49378] `fns` is the object with all functions that a query passes to its callbacks.

[^POS-49378]: **POS-49378.** An extension must say with `self` on which fields a query function appears: on those with a certain codec, on all whose codec has certain traits, or on lists. *Scope:* Query functions that are to be methods of a field. A function without `self` can be called only through `fns`.

If a built-in comparison would be wrong for a type of yours, you leave it out in the codec,[^POS-73524] and offer a function of your own instead[^POS-91819] ([Adding a type](../types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)).

[^POS-73524]: **POS-73524.** If a built-in operator would be wrong for the values of a type, its codec must not declare the trait that offers this operator. *Scope:* Every codec, for example one for encrypted text, whose equal values can differ in the database. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)
[^POS-91819]: **POS-91819.** If a built-in operator would give wrong results for a type of an extension, the extension must offer its own function under a name that begins with the name of the extension. *Scope:* Every such type, such as `cipherstashEq` for encrypted text, so that whoever reads the query sees that this is another comparison. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)

## A function's name should begin with the name of its extension

A name such as `statsStddev` avoids nearly every clash with the names of others, now and later. We recommend it also for an extension that stays in your own application,[^POS-91747] for three reasons:

[^POS-91747]: **POS-91747.** An extension should put its own name in front of the names of its functions. *Scope:* Every extension except Prisma's own, whose functions have names such as `vectorNorm`. A name such as `cipherstashEq` is unlikely to be used by a later release or another extension, isn't among the names that are refused from the first day (POS-50626), and shows in a query where the function comes from. *Explained in:* [Publishing an extension](publishing-an-extension.md#begin-a-functions-name-with-the-name-of-your-extension)

- **Some names are refused from the first day.** A query function can't have the name of one of Prisma ORM's own functions in release 8.0, such as `eq`, `ilike` or `sum`.[^POS-50626] An aggregate may have the name of a common one, but only for types of your own.[^POS-37567]
- **A later release can force you to rename a function.** This happens if the support for your database, or one of our own extensions, adds one with the same name for the same type. The application then doesn't start until you have renamed yours.[^POS-40765] The aggregate above would be affected if it were called `stddev`, and a release for PostgreSQL brought an aggregate `stddev` for numbers. If Prisma ORM only adds a built-in function or a method of a field, yours goes on working.[^POS-59886]
- **Whoever reads the query sees where the function comes from,** as with `cipherstashEq` for encrypted values.[^POS-91819]

[^POS-50626]: **POS-50626.** Prisma ORM must refuse a query function of an extension that has the name of one of its own functions in release 8.0, or a name that every object or promise in JavaScript has. *Scope:* Extensions for SQL databases. The names are those of the built-in functions, of the methods of a field, and of the functions and aggregates of all SQL targets in release 8.0, so `ilike` is refused on SQLite, too. The names of a SQL target that came later, or from somebody else, are refused only for the same type. The names in Prisma's own extensions, such as `cosineDistance`, aren't refused. An aggregate may have the name of one of the target's, such as `sum`, if it is for another type of input. The refusal comes when a command loads the config and when the client starts. *Explained in:* [Publishing an extension: Begin a function's name with the name of your extension](publishing-an-extension.md#begin-a-functions-name-with-the-name-of-your-extension), [Publishing an extension: If a later release uses the same name, queries normally call yours](publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)
[^POS-40765]: **POS-40765.** If a later release adds a name to the target or to one of Prisma's own extensions where neither it nor the extension's can give way, the client must refuse to start until the extension has renamed its own. *Scope:* SQL databases: two functions for the same type, two functions for lists, or a function without `self`; two aggregates for the same type of input; an aggregate beside a function of this name, except an aggregate of the target beside a function of the extension; and two methods under `using` for the same model. A command that loads the config refuses it, too, except for the methods under `using`. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Publishing an extension](publishing-an-extension.md), [Publishing an extension: If a later release uses the same name, queries normally call yours](publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)
[^POS-59886]: **POS-59886.** If a later release of Prisma ORM adds a function or a method with a name that an extension already uses, existing queries must still call the extension's. *Scope:* SQL databases: built-in functions, methods of a field and of the ORM client, and an aggregate of the target if the extension's is an ordinary function. The same applies to a function that the target or one of Prisma's own extensions adds for another type: a call through `fns` whose first argument is a plain value still calls the extension's. The exception are names of the target or of Prisma's own extensions where neither can give way, such as two functions for the same type: the client then refuses to start (POS-40765). *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Publishing an extension](publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)

The functions of our own extensions, such as `vectorNorm`, have no such names. What happens in each case is explained on [Publishing an extension](publishing-an-extension.md).

## An extension can add methods to each model

A method on a model can filter and sort together, which a function on a field can't, with the settings that the contract has for an index. In `db.orm.public.Post.using.embedding_nearest(embedding)`, for example, pgvector's package sorts the posts by their distance.[^POS-51602]

You supply a function that gets one model and returns the methods that fit its fields and indexes. They are under `using`.[^POS-51602] You also declare the methods as types, with their arguments and with `filters` and `orders`, and add them to the interface `CollectionMethodRegistry`, so that TypeScript knows them.[^POS-253523] Each method gets the query so far, and returns it with a filter, an order, or both. So other calls can stand before and after it.[^POS-90512] This exists for the ORM client on SQL databases ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).

[^POS-253523]: **POS-253523.** An extension must declare its methods under `using` as types too, with their arguments. *Scope:* Every such method, in the interface `CollectionMethodRegistry`, because TypeScript doesn't know the method otherwise. The types also say whether the method filters and sorts (POS-28016).
[^POS-90512]: **POS-90512.** A method under `using` may only add a filter, an order, or both to the query on which it is called. *Scope:* Every method that an extension gives the ORM client on SQL databases, so that other calls can stand before and after it.

Four rules apply to these methods:

- **`filters` and `orders` say whether a method always filters, and whether it always sorts.** `deleteAll()` is allowed only on a query with a filter. `embedding_nearest` filters only if the caller gives a `maxDistance`, so it has `filters: false`. With `filters: true`, a deletion could remove every row.[^POS-28016]
- **It refuses a field of an object that is `undefined`.** Otherwise a condition would be left out without anybody noticing. For whole arguments, the client does this itself.[^POS-57114]
- **It exists only because of something that your extension has brought into the contract,** such as a field of your type, or because of what every contract for this database has. TypeScript knows the methods in the whole program as soon as one file imports your extension. If you made a method for every `jsonb` column, TypeScript would also show it on clients that don't have the extension. If the methods make sense on only one database, their types check for which one the contract is.[^POS-12041]
- **You choose the name.** Prisma's own packages take it from the field or the index, as in `embedding_nearest`, so that one can predict it.[^POS-46029] If two extensions have a method of the same name for one model, Prisma ORM refuses them.[^POS-43473] And if a later release of the support for your database brings one with this name, you have to rename yours.[^POS-40765] A name of your own in front avoids both.[^POS-91747]

[^POS-28016]: **POS-28016.** An extension must declare for a method under `using` whether it always filters and whether it always sorts, and must not declare a filter for one that filters only sometimes. *Scope:* Every such method. An update or a delete needs a filter, so a wrong declaration would let one through that changes every row.
[^POS-57114]: **POS-57114.** A method under `using` that takes an object must itself refuse a field of it that is `undefined`. *Scope:* Every such method on SQL databases, because a condition that is left out could make a query read or change rows that the caller didn't mean. The client itself refuses an argument that is `undefined`.
[^POS-12041]: **POS-12041.** The function that makes methods under `using` must go only by what the extension itself has brought into the contract, or by what every contract for this database has. *Scope:* Every extension with such methods, because TypeScript would otherwise show them on clients that don't have the extension. If the methods make sense on only one database, their types must check for which database the contract is, because the types are known in the whole program. This isn't needed if they come only from fields with a codec of the extension itself, as for pgvector.
[^POS-46029]: **POS-46029.** An extension must choose the names of its methods under `using` itself. *Scope:* Every such method. Prisma's own packages use the name of the field or the index that the method serves, as in `embedding_nearest`. A method for a whole table has no such name, and the package chooses one.
[^POS-43473]: **POS-43473.** If two extensions bring a function with the same name for the same type, Prisma ORM must refuse the combination and name both. *Scope:* Query functions and aggregates, when a command loads the config and when the client starts. The same applies to two functions for lists, and if one of the two has no `self`. An aggregate and a query function of the same name are refused for any types, even if one extension brings both. Two methods under `using` with the same name for the same model are refused when the client starts, and are a type error when called. *Explained in:* [Extensions: Queries call an extension's functions like built-in ones](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [Extensions: An extension adds types and functions, and never replaces existing ones](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Publishing an extension](publishing-an-extension.md#begin-a-functions-name-with-the-name-of-your-extension)

## You describe a kind of index by its name and options

You supply the name of the kind of index and a check of its options, and Prisma ORM writes the SQL.[^POS-87554] This is `hnsw` in pgvector's package, with a check that uses the library arktype:

[^POS-87554]: **POS-87554.** Prisma ORM must write the SQL of an index of an extension's type itself, and accept no function of the extension for it. *Scope:* Every index type that an extension adds, because a mistake in one could let a value be read as SQL.

```ts
import { type } from 'arktype';

// `wholeNumberFrom` is a small function of the package itself
defineIndexTypes().add('hnsw', {
  options: type({
    '+': 'reject',
    'm?': wholeNumberFrom(2, 100),
    'ef_construction?': wholeNumberFrom(4, 1000),
  }),
});
```

The name has to be that of an *access method*, PostgreSQL's word for how an index is built and searched.[^POS-36417] Instead of arktype, you can use any library that supports *Standard Schema*, a common interface of such libraries. The check has to answer at once, and not with a promise.[^POS-74671] It should refuse options that it doesn't know, as `'+': 'reject'` does here, because these are most likely typing errors, unless you leave the options open on purpose.[^POS-80685]

[^POS-74671]: **POS-74671.** An extension may write the check for the options of an index type with any library that supports Standard Schema. *Scope:* Every index type that an extension adds. The check must answer at once: Prisma ORM refuses one that returns a promise.
[^POS-80685]: **POS-80685.** The check for the options of an index type should refuse options that it doesn't know. *Scope:* Every index type that an extension adds, unless its options are deliberately open, for example for those of later versions. It is a recommendation: Prisma ORM doesn't enforce it.

You can't supply SQL for an index. The options are plain values, and Prisma ORM can write them safely by itself. If each extension put its own text together, a mistake in one could let a value be read as SQL ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).[^POS-87554]

## You name the types for which your function generates values

An extension can bring a function such as `slugid()`, with which the client generates the value of a field, as in `@onCreate(slugid())`. You declare the function with its arguments,[^POS-98000] and say for which types it can be used, by the ids of their codecs, and which code makes the value for each.[^POS-54379] This code is called a *generator*[^TRM-122342] ([Generated values](../types-and-values/generated-values.md)).

[^POS-98000]: **POS-98000.** One package must declare a generator function with its arguments, and any package may then say which generator it stands for with its own codecs. *Scope:* Every function that generates values, so whoever adds a type can make `now()` or `uuid()` work for it. *Explained in:* [Generated values](../types-and-values/generated-values.md#the-kind-of-value-that-now-generates-depends-on-the-field)
[^TRM-122342]: **TRM-122342.** **Generator** A generator is the part of the client that makes a value which a write leaves out. *Explained in:* [Glossary](../../glossary.md#generator), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)

You can also make an existing function work for your own type, such as `now()` for a new type of dates.[^POS-98000] If two packages do this for the same function and the same codec, it is an error.[^POS-94861]

[^POS-94861]: **POS-94861.** If two packages name a generator for the same function and the same codec, this must be an error. *Scope:* Functions that generate values in the client.

## An extension can add new kinds of database objects to the contract

The contract can list a kind of object that Prisma ORM doesn't know, such as a materialized view,[^POS-98158] if you supply three parts for it, which carry the same identifier.[^POS-51025] This page doesn't say how such an object is then created in the database:

[^POS-51025]: **POS-51025.** The class, the factory function and the description of the block for a new kind of database object must carry the same identifier. *Scope:* Every kind of database object that an extension or a target adds. The block is needed only if the object can be written in a Prisma schema.

- **The class** represents such an object while Prisma ORM works with the contract.[^POS-51025]
- **The function** makes an object of this class from what somebody has written in the contract source.
- **The description of the block** says how the object is written in a Prisma schema: the keyword, and which values the block takes.[^POS-53174]

[^POS-53174]: **POS-53174.** A target or an extension must describe as data what it adds to the Prisma Schema Language. *Scope:* Every block, attribute and type that it adds: how it is called, and which values it takes. The description can also demand that a block and an attribute go together. For a block or an attribute, it also brings a function that makes entries of the contract from it. *Explained in:* [Emitting the contract](../data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language: Prisma Schema Language](../data-contract/prisma-schema-language.md#prisma-schema-language), [Prisma Schema Language: Targets and extensions can add blocks and types, but no new grammar](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar)

With the identifier, Prisma ORM finds the function that belongs to a block. If a block has none, it refuses your extension when it is loaded.[^POS-79936] Without a block, the object can be written only in TypeScript[^POS-51025] ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).

[^POS-79936]: **POS-79936.** Prisma ORM must refuse, when an extension is loaded, a block for which it brings no factory function. *Scope:* Every block that an extension or a target adds.

Prisma ORM itself reads the block, so you bring no parser.[^POS-87871] Your block can have attributes of its own, but you can't add any to models or fields.[^POS-64273] If it would depend on a case which values the block may have, use a keyword for each case.[^POS-60260] PostgreSQL's support, for example, has `policy_select` and `policy_update`, and not one `policy` ([ADR 126](../../../architecture%20docs/adrs/ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)).

[^POS-87871]: **POS-87871.** Only Prisma ORM itself may read the text of a Prisma schema, and no target or extension may bring code for this or change the grammar. *Scope:* Every target and every extension. The exception is the text of a literal with a tag, which the type of the tag reads. *Explained in:* [Prisma Schema Language](../data-contract/prisma-schema-language.md), [Prisma Schema Language: Prisma Schema Language](../data-contract/prisma-schema-language.md#prisma-schema-language), [Prisma Schema Language: Targets and extensions can add blocks and types, but no new grammar](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar), [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)
[^POS-64273]: **POS-64273.** Attributes for fields may come only from the family, and attributes for models only from the family and the target. *Scope:* Attributes of fields and of models in a Prisma schema. The attributes of a block come from whoever adds the block, also from an extension. *Explained in:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar), [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)
[^POS-60260]: **POS-60260.** If it would depend on a case which keys a block may have, whoever adds the block must use one keyword for each case, and not rules within one block. *Scope:* Every block of an extension or a target, such as `policy_select` and `policy_update` of the PostgreSQL target. The function that turns a block into an entry of the contract can still refuse values that don't fit together.

You also bring a check for such objects as they are in the contract, which refuses a key that it doesn't know.[^POS-12864]

[^POS-12864]: **POS-12864.** An extension must bring checks for its kinds of database objects as they stand in the contract, and for the arguments of its types, and these must refuse a key that they don't define. *Scope:* Every kind of object and every type that an extension adds. For the options of an index type, refusing unknown ones is only recommended.

## An extension with tables has its own contract and migrations

An extension with tables is worked on like an application: it has a config and models, `contract emit` writes its contract, and `migration plan` its migrations.[^POS-314321] The descriptor then contains the emitted `contract.json`,[^POS-17366] all migrations, and which contract is the newest.[^POS-24936] If the parts don't fit together, Prisma ORM refuses the extension.[^POS-42772] If a service such as Supabase creates the tables, there are no migrations[^POS-68219] ([Contract spaces](../migrations/contract-spaces.md)).

[^POS-314321]: **POS-314321.** The author of an extension with tables must be able to work on it with the same commands as on an application: `contract emit` writes its contract, and `migration plan` its migrations. *Scope:* Every extension that creates its tables itself, with a config and models of its own.
[^POS-17366]: **POS-17366.** The contract that an extension brings must be the emitted `contract.json`. *Scope:* Every extension with a contract of its own, because only the file states the version of its format.
[^POS-24936]: **POS-24936.** The descriptor of an extension with tables must contain its contract, all its migrations, and the statement of which contract is the newest. *Scope:* Every extension with a contract of its own. One whose tables a service creates has no migrations.
[^POS-42772]: **POS-42772.** Prisma ORM must refuse an extension whose contract, migrations and newest contract don't fit together. *Scope:* Every extension with a contract of its own, when it is loaded, for example if the hash that it states doesn't match its newest contract.

With each migration, you should also ship the contract that the database satisfies after it. A project can require that its database stores the contract of each migration that has run. Without these files, it can't run the migrations that don't end at the newest contract.[^POS-24668]

[^POS-24668]: **POS-24668.** An extension should ship, with each of its migrations, the contract that is satisfied after it. *Scope:* Every extension with migrations. Without it, a project that requires storing each contract in the database can't run the migrations that don't end at the newest contract. *Explained in:* [Publishing an extension](publishing-an-extension.md#an-extensions-version-should-show-the-release-that-it-needs)

What a contract can't list, such as a function in the database, you create in a migration. This migration gets an id for what it provides, a *data invariant*, because the contract doesn't show it.[^POS-54113]

[^POS-54113]: **POS-54113.** A migration of an extension that creates something a contract can't describe must have an id for what it provides, a data invariant. *Scope:* Every extension with migrations, for example for functions of the database. *Explained in:* [Contract spaces: No table belongs to two contract spaces](../migrations/contract-spaces.md#no-table-belongs-to-two-contract-spaces), [Contract spaces: Only an extension's own migrations change its tables](../migrations/contract-spaces.md#only-an-extensions-own-migrations-change-its-tables)

Leave out what the application has to decide.[^POS-96594] If your tables need pgvector on the server, for example, the application declares it. A database can have it only once, and in which schema is up to the project[^POS-89367] ([ADR 312](../../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity,%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)).

[^POS-96594]: **POS-96594.** What the application has to decide must not stand in the contract of an extension. *Scope:* Every extension with a contract of its own. Above all, this is a PostgreSQL extension such as pgvector, which the application declares itself.
[^POS-89367]: **POS-89367.** Prisma ORM must refuse a package whose contract declares a PostgreSQL extension, because only the application may declare one. *Scope:* Every extension of Prisma ORM for PostgreSQL. A database can have the PostgreSQL extension only once, and in which schema it belongs is a decision of the project. *Explained in:* [Glossary](../../glossary.md#extension), [Extensions](../extensions.md#contractjson-lists-an-extensions-types-and-indexes-as-data)

## An extension can bring an operation that any migration may contain

You bring an operation of your own if the ordinary ones can't express a change. It stands in the migration as finished statements, which you write. It also has the checks that run before and after it, with the [same exceptions](../migrations/running.md#db-migrate-checks-the-database-before-and-after-each-operation) as other operations, and a class that says what it does to the data.[^POS-28812] How it gets into a migration isn't explained here. All names in it, such as that of an index, follow from its arguments, so that it is the same on every machine[^POS-76107] ([ADR 116](../../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).

[^POS-76107]: **POS-76107.** All names in a migration operation that an extension brings must follow from its arguments, so that it is the same on every machine. *Scope:* Every such operation.

If an operation is needed for each column of your type, Prisma ORM can ask your codec for it while a migration is planned ([Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-operations-to-a-migration)).[^POS-77863]

## The same input always gives the same contract, migration and SQL

Your code has to return the same result for the same input whenever a contract is emitted, a migration planned or a query written. Otherwise, the hash of a contract would change without a cause, and the same query could become two statements. A function that generates ids is the exception, because it is meant to give different values.[^POS-97492]

[^POS-97492]: **POS-97492.** The same input must always give the same result in an extension. *Scope:* What an extension does while a contract is emitted, a migration is planned or a query is written. Otherwise the same models could give two contracts, and the same query two statements. A function that generates an id is meant to give different values.

Your code uses neither the network nor the file system nor the database while a contract is emitted,[^POS-29234] and neither of the first two while the parts of the extension are registered.[^POS-68969] Only a codec may wait for a service, when it converts a value of a query.[^POS-62699] And importing the extension has no effects, except that TypeScript learns its methods under `using`.[^POS-87489]

[^POS-29234]: **POS-29234.** While a contract is emitted, an extension must not use the network, the file system or the database, so that the same models always give the same contract. *Scope:* Every extension, with the same version of its package. *Explained in:* [Extensions](../extensions.md#contractjson-lists-an-extensions-types-and-indexes-as-data)
[^POS-68969]: **POS-68969.** While the parts of an extension are registered, it must not use the network or the file system. *Scope:* Every extension, in the commands and in the client. A codec may wait for a service when it converts a value.
[^POS-62699]: **POS-62699.** A codec may wait for something, such as a key from a service, and the application must still get finished values in its rows. *Scope:* The two conversions for queries, on every database. *Explained in:* [Types and values](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back), [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-be-asynchronous)
[^POS-87489]: **POS-87489.** Importing an extension must have no side effects. *Scope:* Every entry point of every extension. TypeScript learns from an import which methods the extension has under `using`.

Don't rely on being run by a hosted service that works with the contracts of its customers, such as one that checks schemas. It reads `contract.json`, and runs the code of an extension only if it has expressly decided to.[^POS-66730] Even then, it isn't meant to allow arbitrary access to the network, or the cloning of repositories.[^POS-89460]

[^POS-66730]: **POS-66730.** An extension can't rely on being run by a hosted service: the service works from `contract.json`, and runs the code of an extension only if it has expressly decided to. *Scope:* Every hosted service that works with the contracts of its customers, such as one that checks queries or schemas. An application that is deployed to a host runs its extensions as usual.
[^POS-89460]: **POS-89460.** A hosted service that runs an extension isn't meant to allow it arbitrary access to the network, or the cloning of repositories. *Scope:* Every hosted service that works with the contracts of its customers, such as one that checks queries or schemas.

Your code also has to cost little. Emitting a contract may take longer for a larger schema, but not because your extension has much code.[^POS-44187] Writing the SQL takes time in proportion to the size of the query.[^POS-52355]

[^POS-44187]: **POS-44187.** Emitting a contract may take longer for a larger schema, but must not because an extension has much code. *Scope:* Every extension.
[^POS-52355]: **POS-52355.** Writing the SQL for what an extension adds must take time in proportion to the size of the query. *Scope:* Every extension.
