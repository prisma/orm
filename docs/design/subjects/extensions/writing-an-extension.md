---
type: Subject Page
title: "Writing an extension"
description: "How you write an extension: what you describe for each thing that it adds, such as an aggregate, a query function, methods on a model, a kind of index, generated values, database objects, tables or a migration operation, what Prisma ORM does with the description, and where you write SQL yourself. For example: an extension describes a new kind of index, but writes no SQL for it. What an extension is for is explained on Extensions, and what others can rely on when you publish it on Publishing an extension."
x-belongs-to: /design/subjects/extensions.md
---

# Writing an extension

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

To write an extension, you describe to Prisma ORM what it adds: what a type or a function is called, which values it takes, what it returns. Prisma ORM then decides when and where this is used. It checks the arguments, puts a function into queries, plans migrations and compares contracts, in the same way for every extension.

Some descriptions contain functions of yours, which Prisma ORM calls when it needs them. For a query function, for example, you supply the piece of SQL that it becomes.

Whether you need an extension at all, or only raw SQL or a function of your own, is on [Extensions](../extensions.md#for-many-needs-raw-sql-middleware-or-a-function-of-your-own-is-enough). What you have to describe depends on what you want to add:

| You want to add | You describe | For | Explained |
| --- | --- | --- | --- |
| an aggregate, such as a standard deviation | its name, input and result, and its SQL | SQL databases | [below](#an-aggregate-is-described-by-its-name-its-input-and-its-result) |
| a query function | a TypeScript function that returns SQL | SQL databases | [below](#a-query-function-returns-a-piece-of-the-query-with-the-sql-that-you-write) |
| methods on a model | a function that gets a model and returns its methods | SQL databases | [below](#an-extension-can-give-each-model-methods-that-fit-its-fields-and-indexes) |
| a kind of index | its name, and a check of its options | PostgreSQL | [below](#for-a-kind-of-index-you-supply-its-name-and-a-check-of-its-options-and-no-sql) |
| a function that generates values | for which codecs it can be used, and the code for each | every database | [below](#a-function-that-generates-values-works-only-for-the-types-that-you-name) |
| a kind of database object | a class, a function, and a block for the Prisma schema | SQL databases | [below](#an-extension-can-add-a-new-kind-of-database-object-such-as-a-materialized-view-to-the-contract) |
| tables | a contract and migrations | every database | [below](#an-extension-with-tables-has-its-own-contract-and-migrations) |
| a change to a database that the ordinary operations can't make | an operation with its checks | every database | [below](#an-extension-can-bring-an-operation-that-any-migration-may-contain) |
| a column type | a data type, codecs and a name | every database | [Adding a type](../types-and-values/adding-a-type.md) |
| work for each column of your type in a migration | a function of the codec | PostgreSQL and SQLite | [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes) |
| something that happens with every query | a middleware, which has no descriptor. The same package can bring it | every database | [Writing a middleware](../runtime-and-middleware/writing-middleware.md) |
| settings on the connection | a runtime that extends that of the database | SQL databases | [Extending the runtime](../runtime-and-middleware/extending.md) |
| support for a whole database | a *target* | any database | [Adding a database](../databases/adding-a-database.md) |
| a service that tries out migrations before a deploy | the service, to which Prisma ORM hands the migration. Prisma ORM has none itself | every database | [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md) |
| suggestions for the project | an *advisor*, which looks at the state of the project. It blocks nothing unless the team wants that | every database | [ADR 101](../../../architecture%20docs/adrs/ADR%20101%20-%20Advisors%20Framework.md) |

## An extension lists what it adds in two descriptors, one for the commands and one for the client

A *[descriptor](../../glossary.md#descriptor)* is the object in which your extension lists what it adds. There are usually two, because the commands and the application need different things from it. This extension adds the standard deviation, for an application that wants to know how much the views of its posts vary:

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

This is the whole extension, and it can stay in a file of your application. Take the lines with `create` and `codecs` over as they are. You name the first descriptor in the config, run `contract emit`, and name the second when you create the client ([Extensions](../extensions.md#an-extension-is-used-only-if-you-add-it-in-the-config-and-in-the-code-that-creates-the-client)). A query then calls the aggregate beside the built-in ones:

```ts
const spread = await db.orm.public.Post.aggregate((aggregate) => ({
  meanViews: aggregate.avg('viewCount'),
  viewSpread: aggregate.statsStddev('viewCount'),
}));
```

Both descriptors contain the aggregate. From the first, `contract emit` writes the types, so TypeScript knows `statsStddev`. From the second, the client learns how to write it in SQL. If only the first had it, TypeScript would offer a function that the client doesn't have.

Each kind of thing has its own field in the descriptors, and not every kind is needed in both:

| Kind of thing | Descriptor for the commands | Descriptor for the client |
| --- | --- | --- |
| aggregate | `types.aggregateDescriptors` | `types.aggregateDescriptors` |
| query function | `queryOperations`, and `types.queryOperationTypes`, which names the module with its types | `queryOperations` |
| methods on a model | | `collectionMethods`, and their types in `CollectionMethodRegistry` (see [below](#an-extension-can-give-each-model-methods-that-fit-its-fields-and-indexes)) |
| kind of index | `indexTypes` | |
| function that generates values | `generatorFunctions`, and `controlMutationDefaults` with `generatorDescriptors`, which registers the id of the generator | `mutationDefaultGenerators`, with the code that makes the value |
| kind of database object | `authoring.entityTypes` and `authoring.pslBlockDescriptors` | |
| tables | `contractSpace` | |

An operation for a migration has no field here, and this page doesn't say how it gets into a migration.

Complete examples are the package for [pgvector](../../../../packages/3-extensions/pgvector/src), and for tables [`audit`](../../../../examples/multi-extension-monorepo/packages/audit).

If your extension is a package, each descriptor has an entry point of its own, `/control` and `/runtime`. So an application doesn't load code that only the commands need. If models can also be written in TypeScript with it, a third entry point, `/pack`, has what they need.

A descriptor names the database for which it is made, and the *[family](../../glossary.md#family)* to which this belongs, here the SQL databases. So it is a type error to use an extension for PostgreSQL with MySQL.

## An aggregate is described by its name, its input and its result

An aggregate computes one value from many, and you state everything about it that Prisma ORM has to know. In the example, these are the lines of `standardDeviation`:

- **`operation`** is the name.
- **`input`** says which columns it accepts. The *trait* `numeric` stands for all types with which one can calculate.
- **`output`** names the *[codec](../../glossary.md#codec)* of the result, the part that converts it for the application. So you decide here what the application gets: `pg/numeric@1` gives text with every digit, while `avg` in the same query gives a `number`.
- **`nullable`** says whether the result can be `null`. PostgreSQL returns `null` for fewer than two rows. If the result of an aggregate can't be `null`, you also give the value for an empty result, such as zero for a count.
- **`lower`** returns the SQL. The cast is needed because `stddev_samp` returns another type for a column of floating-point numbers than for the others.

Prisma ORM guesses none of this, because a database often returns another type than that of the column.

An aggregate with a name of its own can be used only in what a query returns, and not to filter or sort. The five common names, `count`, `sum`, `avg`, `min` and `max`, are the exception. You can bring one of these for types of your own, as pgvector's package brings `avg` for vectors. The [aggregate descriptor guide](../../../reference/aggregate-descriptor-guide.md) has the details.

## A query function returns a piece of the query, with the SQL that you write

You write a query function in TypeScript. When a query calls it, it computes nothing, but returns a part of the query, with the type of the result and a template for the SQL. You are responsible for this template. This function of pgvector's package computes the *norm* of a vector, its length in space. First comes its type, and then the function itself:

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

The signature of the function is what users see, and the only description of its arguments. TypeScript compares the function with it, but doesn't check whether the forms for `null` are complete. The signature also says when the result can be `null`: here, the first form is for a vector that can't be `null`, and the second for all others. For this, the function has such overloads, at most four, and no type parameters of its own, because the ORM client loses these ([ADR 206](../../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)).

`self` says on which fields the function is a method: on those of one codec, as here, on all whose codec has a certain trait, or on fields that contain lists. Without `self`, it can be called only as `fns.vectorNorm(…)`. `fns` is the object with all functions that a query passes to its callbacks.

If a built-in comparison would be wrong for a type of yours, you leave it out in the codec, and offer a function of your own instead ([Adding a type](../types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)).

## A function's name should begin with the name of its extension

A name such as `statsStddev` avoids nearly every clash with the names of others, now and later. We recommend it also for an extension that stays in your own application, for three reasons:

- **Some names are refused from the first day.** A query function can't have the name of one of Prisma ORM's own functions in release 8.0, such as `eq`, `ilike` or `sum`. An aggregate may have the name of a common one, but only for types of your own.
- **A later release can force you to rename a function.** This happens if the support for your database, or one of our own extensions, adds one with the same name for the same type. The application then doesn't start until you have renamed yours. The aggregate above would be affected if it were called `stddev`, and a release for PostgreSQL brought an aggregate `stddev` for numbers. If Prisma ORM only adds a built-in function or a method of a field, yours goes on working.
- **Whoever reads the query sees where the function comes from,** as with `cipherstashEq` for encrypted values.

The functions of our own extensions, such as `vectorNorm`, have no such names. What happens in each case is explained on [Publishing an extension](publishing-an-extension.md).

## An extension can give each model methods that fit its fields and indexes

A method on a model can filter and sort together, which a function on a field can't, with the settings that the contract has for an index. In `db.orm.public.Post.using.embedding_nearest(embedding)`, for example, pgvector's package sorts the posts by their distance.

You supply a function that gets one model and returns its methods. They are under `using`. You also declare the methods as types, with their arguments and with `filters` and `orders`, and add them to the interface `CollectionMethodRegistry`, so that TypeScript knows them. Each method gets the query so far, and returns it with a filter, an order, or both. So other calls can stand before and after it. This exists for the ORM client on SQL databases ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).

Four rules apply to these methods:

- **`filters` and `orders` say whether a method always filters, and whether it always sorts.** `deleteAll()` is allowed only on a query with a filter. `embedding_nearest` filters only if the caller gives a `maxDistance`, so it has `filters: false`. With `filters: true`, a deletion could remove every row.
- **It refuses a field of an object that is `undefined`.** Otherwise a condition would be left out without anybody noticing. For whole arguments, the client does this itself.
- **It exists only because of something that your extension has brought into the contract,** such as a field of your type, or because of what every contract for this database has. TypeScript knows the methods in the whole program as soon as one file imports your extension. If you made a method for every `jsonb` column, TypeScript would also show it on clients that don't have the extension. If the methods make sense on only one database, their types check for which one the contract is.
- **You choose the name.** Prisma's own packages take it from the field or the index, as in `embedding_nearest`, so that one can predict it. If two extensions have a method of the same name for one model, Prisma ORM refuses them. And if a later release of the support for your database brings one with this name, you have to rename yours. A name of your own in front avoids both.

## For a kind of index, you supply its name and a check of its options, and no SQL

The description of a kind of index is its name and a check of its options. This is `hnsw` in pgvector's package, with a check that uses the library arktype:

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

The name has to be that of an *access method*, PostgreSQL's word for how an index is built and searched. Instead of arktype, you can use any library that supports *Standard Schema*, a common interface of such libraries. The check has to answer at once, and not with a promise. It should refuse options that it doesn't know, as `'+': 'reject'` does here, because these are most likely typing errors, unless you leave the options open on purpose.

You can't supply SQL for an index. The options are plain values, and Prisma ORM can write them safely by itself. If each extension put its own text together, a mistake in one could let a value be read as SQL ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

## A function that generates values works only for the types that you name

An extension can bring a function such as `slugid()`, with which the client generates the value of a field, as in `@onCreate(slugid())`. You declare the function with its arguments, and say for which types it can be used, by the ids of their codecs, and which code makes the value for each. This code is called a *generator* ([Generated values](../types-and-values/generated-values.md)).

You can also make an existing function work for your own type, such as `now()` for a new type of dates. If two packages do this for the same function and the same codec, it is an error.

## An extension can add a new kind of database object, such as a materialized view, to the contract

The contract can list a kind of object that Prisma ORM doesn't know, such as a materialized view, if you supply three parts for it, which carry the same identifier. This page doesn't say how such an object is then created in the database:

- **The class** represents such an object while Prisma ORM works with the contract.
- **The function** makes an object of this class from what somebody has written in the contract source.
- **The description of the block** says how the object is written in a Prisma schema: the keyword, and which values the block takes.

With the identifier, Prisma ORM finds the function that belongs to a block. If a block has none, it refuses your extension when it is loaded. Without a block, the object can be written only in TypeScript ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).

Prisma ORM itself reads the block, so you bring no parser. Your block can have attributes of its own, but you can't add any to models or fields. If it would depend on a case which values the block may have, use a keyword for each case. PostgreSQL's support, for example, has `policy_select` and `policy_update`, and not one `policy` ([ADR 126](../../../architecture%20docs/adrs/ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)).

You also bring a check for such objects as they are in the contract, which refuses a key that it doesn't know.

## An extension with tables has its own contract and migrations

An extension with tables is worked on like an application: it has a config and models, `contract emit` writes its contract, and `migration plan` its migrations. The descriptor then contains the emitted `contract.json`, all migrations, and which contract is the newest. If the parts don't fit together, Prisma ORM refuses the extension. If a service such as Supabase creates the tables, there are no migrations ([Contract spaces](../migrations/contract-spaces.md)).

With each migration, you should also ship the contract that the database satisfies after it. A project can require that its database stores the contract of each migration that has run. Without these files, it can't run the migrations that don't end at the newest contract.

What a contract can't list, such as a function in the database, you create in a migration. This migration gets an id for what it provides, a *data invariant*, because the contract doesn't show it.

Leave out what the application has to decide. If your tables need pgvector on the server, for example, the application declares it. A database can have it only once, and in which schema is up to the project ([ADR 312](../../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity,%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)).

## An extension can bring an operation that any migration may contain

You bring an operation of your own if the ordinary ones can't express a change. It stands in the migration as finished statements, which you write. It also has the checks that run before and after it, with the [same exceptions](../migrations/running.md#db-migrate-checks-the-database-before-and-after-each-operation) as other operations, and a class that says what it does to the data. How it gets into a migration isn't explained here. All names in it, such as that of an index, follow from its arguments, so that it is the same on every machine ([ADR 116](../../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).

If an operation is needed for each column of your type, Prisma ORM can ask your codec for it while a migration is planned ([Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)).

## The same input always gives the same contract, migration and SQL

Your code has to return the same result for the same input whenever a contract is emitted, a migration planned or a query written. Otherwise, the hash of a contract would change without a cause, and the same query could become two statements. A function that generates ids is the exception, because it is meant to give different values.

Your code uses neither the network nor the file system nor the database while a contract is emitted, and neither of the first two while the parts of the extension are registered. Only a codec may wait for a service, when it converts a value of a query. And importing the extension has no effects, except that TypeScript learns its methods under `using`.

Don't rely on being run by a hosted service that works with the contracts of its customers, such as one that checks schemas. It reads `contract.json`, and runs the code of an extension only if it has expressly decided to. Even then, it isn't meant to allow arbitrary access to the network, or the cloning of repositories.

Your code also has to cost little. Emitting a contract may take longer for a larger schema, but not because your extension has much code. Writing the SQL takes time in proportion to the size of the query.
