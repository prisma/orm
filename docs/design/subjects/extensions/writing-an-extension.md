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

[^POS-31117]: **POS-31117.** The package of an extension must export its descriptor for the commands at `/control` and the one for the client at `/runtime`. *Applies to:* Most extensions that are packages of their own. If a team keeps an extension in the application's code, the config and the client import the descriptors from there. Middleware has no descriptor. The extension for Supabase has no `/control`, the config names its `/pack`, and its `/runtime` has the function `supabase()`.

- `/control` exports the one that the config names. Commands such as `contract emit` and `migration plan` use it.
- `/runtime` exports the one that the client gets. It is used while queries are built and run.

If contracts can also be written in TypeScript with the extension, a further entry point, `/pack`, has what they need, without any code for the client.[^POS-81858] The extension for Supabase has no `/control`, and the config names its `/pack`.

[^POS-81858]: **POS-81858.** What a contract in TypeScript needs to name an extension must be at the entry point `/pack`, without any code for the client. *Applies to:* Every extension with which contracts can be written in TypeScript. Helpers for single columns can be at `/column-types`, such as `arktypeJson`, and the models of an extension with a contract of its own at `/contract`, such as `AuthUser`.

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

[^POS-38120]: **POS-38120.** An extension must bring an aggregate in both descriptors, because `contract emit` takes the types from the one and the client the function from the other. *Applies to:* Every aggregate of an extension. If only the first had it, TypeScript would offer a function that the client doesn't have.

A descriptor names the family and the target for which it is made. So it is a type error to use an extension for PostgreSQL with MySQL ([ADR 152](../../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).[^POS-46710]

[^POS-46710]: **POS-46710.** The descriptor of an extension must name the family and the target for which it is made, and using it with another one must be a type error. *Applies to:* Every extension, for example one for PostgreSQL with MySQL.

## Adding a type takes a data type, codecs and a name such as `pgvector.Vector`

An extension registers these parts once, and everything in Prisma ORM works from them ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md), [Adding a type](../types-and-values/adding-a-type.md)):[^POS-44741]

[^POS-44741]: **POS-44741.** A target or an extension must describe a type only once, for all parts of Prisma ORM. *Applies to:* Every type: the data type, its codecs, its name for the source, and its tag if it needs one. *Why:* [Adding a type](../types-and-values/adding-a-type.md#an-extension-describes-a-type-once-for-all-parts-of-prisma-orm)

- **The data type** says what the type is called in the database, which parameters it has, such as the length of a vector, and which values it can hold. It also says from which other types a value may be converted to it.
- **One codec or more** convert its values between the database and the application. There can be several, if applications want the values in different forms. A codec also declares *traits*, which say what can be done with the values, such as comparing or sorting them. The built-in functions go by these.[^POS-39212]
- **The name for models,** such as `pgvector.Vector`, with its arguments. It works in a Prisma schema and in TypeScript. An extension can also offer an *alias*: a short name for a type with fixed arguments, which can include a function that generates the value ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes,%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-48120]
- **A tag,** if values of the type can be written in a Prisma schema and have a form of their own.

[^POS-39212]: **POS-39212.** Queries must offer an operator that needs a trait only for a field whose codec declares this trait, and not by a list of types. *Applies to:* The built-in operators of the ORM client and the query builder, on SQL databases and on MongoDB. Functions that are registered for a certain codec don't depend on traits. *Why:* [Types and values](../types-and-values.md#the-codec-of-a-field-determines-its-typescript-type-and-its-operators), [Adding a type](../types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)
[^POS-48120]: **POS-48120.** An extension may offer an alias, a short name for a type with fixed arguments, which can include functions with which the client generates the value. *Applies to:* Every extension that adds types. Such an alias takes no arguments, and can't contain a default of the database, `@id` or `@unique`. An alias that a team defines itself can contain `@default`.

If the built-in comparison would be wrong for the type, its codec leaves out the trait `equality`.[^POS-73524] The type then has neither `eq` nor `neq` ([what a trait does](../types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)), and the extension offers a function under another name, with its own name in front ([ADR 214](../../../architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md)).[^POS-91819]

[^POS-73524]: **POS-73524.** If a built-in operator would be wrong for the values of a type, its codec must not declare the trait that offers this operator. *Applies to:* Every codec, for example one for encrypted text, whose equal values can differ in the database. *Why:* [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function)
[^POS-91819]: **POS-91819.** If a built-in operator would give wrong results for a type of an extension, the extension must offer its own function under a name that begins with the name of the extension. *Applies to:* Every such type, such as `cipherstashEq` for encrypted text, so that whoever reads the query sees that this is another comparison. *Why:* [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function)

## An index type has a name and a check for its options, and Prisma ORM writes the SQL

The name has to be that of an *access method*, which is PostgreSQL's word for how an index is built and searched, such as `hnsw`.[^POS-36417] Only the support for the database itself can add a kind of index that is called otherwise.[^POS-36417] Two index types of the same name are refused.[^POS-25733] The check for the options can be written with any library that supports *Standard Schema*, a common interface of such libraries. It has to answer at once, and not with a promise.[^POS-74671] Unless the options are deliberately open, it should also refuse those that it doesn't know, because an unknown one is most likely a typing error.[^POS-80685]

[^POS-36417]: **POS-36417.** The name of an index type that an extension adds must be that of an access method of PostgreSQL. *Applies to:* PostgreSQL, such as `hnsw`. Only the PostgreSQL target can add a kind of index that is called otherwise.
[^POS-25733]: **POS-25733.** Prisma ORM must refuse two index types with the same name, and name the type. *Applies to:* The index types of the target and of all extensions of a contract, when the contract is built.
[^POS-74671]: **POS-74671.** An extension may write the check for the options of an index type with any library that supports Standard Schema. *Applies to:* Every index type that an extension adds. The check must answer at once: Prisma ORM refuses one that returns a promise.
[^POS-80685]: **POS-80685.** The check for the options of an index type should refuse options that it doesn't know. *Applies to:* Every index type that an extension adds, unless its options are deliberately open, for example for those of later versions. It is a recommendation: Prisma ORM doesn't enforce it.

An extension can't bring a function that writes the SQL.[^POS-87554] The options are plain values, and Prisma ORM can write them safely by itself. If each extension put its own text together, a mistake in one could let a value be read as SQL ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

[^POS-87554]: **POS-87554.** Prisma ORM must write the SQL of an index of an extension's type itself, and accept no function of the extension for it. *Applies to:* Every index type that an extension adds, because a mistake in one could let a value be read as SQL.

## A new kind of database object consists of a class, a factory function and a block for the Prisma schema

An example is a materialized view, which Prisma ORM doesn't have. All three parts carry the same identifier, by which Prisma ORM connects them ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)):[^POS-51025]

[^POS-51025]: **POS-51025.** The class, the factory function and the description of the block for a new kind of database object must carry the same identifier. *Applies to:* Every kind of database object that an extension or a target adds. The block is needed only if the object can be written in a Prisma schema.

- **The class** represents such an object in the contract while Prisma ORM works with it.
- **The function** creates the object from what the author of the model has written.
- **The description of the block** says how the object is written in a Prisma schema. Without it, the object can be written only in TypeScript.[^POS-51025] A block without the function is refused when the extension is loaded.[^POS-79936]

[^POS-79936]: **POS-79936.** Prisma ORM must refuse, when an extension is loaded, a block for which it brings no factory function. *Applies to:* Every block that an extension or a target adds.

The description says which values the block takes, and Prisma ORM's own parser reads the block.[^POS-87871][^POS-53174] An extension also brings checks for such objects as they stand in the contract, and for the arguments of its types.[^POS-12864] They have to refuse a key that they don't define ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version,%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)). If it would depend on a case which keys the block may have, the extension uses one keyword for each case.[^POS-60260] PostgreSQL's support, for example, has `policy_select` and `policy_update`, and not one `policy` with an operation ([ADR 126](../../../architecture%20docs/adrs/ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)).

[^POS-87871]: **POS-87871.** Only Prisma ORM itself may read the text of a Prisma schema, and no target or extension may bring code for this or change the grammar. *Applies to:* Every target and every extension. The exception is the text of a literal with a tag, which the type of the tag reads. *Why:* [Prisma Schema Language](../data-contract/prisma-schema-language.md), [Prisma Schema Language: Targets and extensions can add blocks and types, but can't change the grammar](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function)
[^POS-53174]: **POS-53174.** A target or an extension must describe as data what it adds to the Prisma Schema Language. *Applies to:* Every block, attribute and type that it adds: how it is called, and which values it takes. The description can also demand that a block and an attribute go together. For a block or an attribute, it also brings a function that makes entries of the contract from it. *Why:* [From a source to the files](../data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Extensions](../extensions.md#the-contract-can-contain-column-types-and-index-types-from-an-extension)
[^POS-12864]: **POS-12864.** An extension must bring checks for its kinds of database objects as they stand in the contract, and for the arguments of its types, and these must refuse a key that they don't define. *Applies to:* Every kind of object and every type that an extension adds. For the options of an index type, refusing unknown ones is only recommended.
[^POS-60260]: **POS-60260.** If it would depend on a case which keys a block may have, whoever adds the block must use one keyword for each case, and not rules within one block. *Applies to:* Every block of an extension or a target, such as `policy_select` and `policy_update` of the PostgreSQL target. The function that turns a block into an entry of the contract can still refuse values that don't fit together.

An extension can declare attributes for its own block.[^POS-64273] It can't add attributes for models or fields, such as `@@rls`: those for fields come from the family, and those for models from the family and the target ([ADR 249](../../../architecture%20docs/adrs/ADR%20249%20-%20Central%20attribute-spec%20registry.md)).[^POS-64273]

[^POS-64273]: **POS-64273.** Attributes for fields may come only from the family, and attributes for models only from the family and the target. *Applies to:* Attributes of fields and of models in a Prisma schema. The attributes of a block come from whoever adds the block, also from an extension. *Why:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar)

## A query function is written in TypeScript and returns a plan node with its SQL template

The signature of the function is what the user sees, and can use what TypeScript offers, such as optional arguments.[^POS-33972] Type parameters are the exception: the ORM client loses them, so the function has overloads instead, and at most four.[^POS-29556] The signature also says when the result can be `null`.[^POS-29556] The function's body returns a node of the query's plan, with the type of the result and a template for the SQL.[^POS-89003] There is no second description of the arguments beside it, so the types and the code can't describe different ones ([ADR 206](../../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)).[^POS-33972]

[^POS-33972]: **POS-33972.** The signature of a query function in TypeScript must be the only description of its arguments: no second one stands beside it. *Applies to:* Every query function that a target or an extension adds on SQL databases, so that the types and the code can't describe different arguments. Its name and the hint `self` are given separately. Whether the overloads for `null` are complete isn't checked by the compiler.
[^POS-29556]: **POS-29556.** The signature of a query function must say when its result can be `null`. *Applies to:* Every query function that a target or an extension adds on SQL databases. If the result is `null` only when an argument is, the last two overloads have the same codec: first the one for arguments that can't be `null`, and directly after it, as the last, the one for all others. Other overloads can stand before them, but the ORM client keeps only the last four. It also loses type parameters, so the signature uses overloads instead. The exception are the numeric operations of the targets, whose signatures the ORM client rebuilds. If the result can be `null` even when no argument is, one signature is enough. If it depends on something else, such as whether a text search covers a single column that can be `null`, the overloads tell these cases apart.
[^POS-89003]: **POS-89003.** A query function of an extension must compute nothing when it is called, but add a node to the query's plan and say how this node is written in SQL. *Applies to:* Every query function that an extension brings for SQL databases. *Why:* [Extensions](../extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client)

A hint called `self` says on which fields the function appears: on those with a certain codec, on all whose codec has a certain trait, or on lists.[^POS-49378] Without it, the function can be called only through `fns`, the object that has all functions in the query builder and in the callbacks of the ORM client.[^POS-49378]

[^POS-49378]: **POS-49378.** An extension must say with `self` on which fields a query function appears: on those with a certain codec, on all whose codec has certain traits, or on lists. *Applies to:* Query functions that are to be methods of a field. A function without `self` can be called only through `fns`.

An aggregate is described by its name, by the type of its input, by the codec of its result, and by whether the result can be `null`.[^POS-84943] If it can't, the description also needs the value for an empty result, such as zero for a count.[^POS-87586] The codec and `null` are stated and never guessed, because the database often returns another type than that of the column.[^POS-84943] If it isn't one of the common aggregates, the extension adds a function that builds the expression, as `stddev` does above.[^POS-32030] Such an aggregate can be used only in what a query returns, and not to filter or sort in the database ([ADR 347](../../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-72004]

[^POS-84943]: **POS-84943.** An extension must state for an aggregate its name, which input it accepts, the codec of its result, and whether the result can be `null`, and Prisma ORM must not guess any of these. *Applies to:* Every aggregate that an extension adds, because the database often returns another type than that of the column. The input can be one type, every type with a certain trait, any, or none. The codec of the result can be a certain one or that of the input, as for `min`.
[^POS-87586]: **POS-87586.** An aggregate whose result can't be `null` must declare the value for an empty result. *Applies to:* Every aggregate that an extension adds, such as zero for a count.
[^POS-32030]: **POS-32030.** An extension must bring a function that builds the SQL expression of an aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max`, and Prisma ORM must refuse the aggregate without it. *Applies to:* Every such aggregate on SQL databases. For the five names, the function is optional.
[^POS-72004]: **POS-72004.** An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort in the database. *Applies to:* Every aggregate on SQL databases, of an extension, such as `stddev`, and of a target, such as `countBigInt`. An aggregate with one of the five names can be used there also if a function builds its expression.

## An extension can give each model ORM client methods that fit its fields

The extension gives the ORM client for SQL databases a function. The client calls it with each model, and gets back the methods that stand under `using` for this model ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).[^POS-51602] In this way, the package for pgvector makes a method such as `embedding_nearest` for each field that contains a vector. When the application calls the method, it gets the query so far, and returns it with a filter, an order, or both.[^POS-90512] So other calls can stand before and after it.

[^POS-51602]: **POS-51602.** The methods that a package works out from each model for the ORM client must stand under `using`. *Applies to:* Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`. *Why:* [Extensions](../extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client), [The ORM client](../queries/orm-client.md#a-filter-that-several-queries-need-is-written-once-as-a-function)
[^POS-90512]: **POS-90512.** A method under `using` may only add a filter, an order, or both to the query on which it is called. *Applies to:* Every method that an extension gives the ORM client on SQL databases, so that other calls can stand before and after it.

- **The methods are declared to TypeScript as well,** with their arguments, and with whether they always filter and sort. This matters for deletions: `deleteAll()` needs a filter, and a method that filters only sometimes must not declare one.[^POS-28016] A method that takes an object has to refuse a field of it that is `undefined`, because a condition would otherwise be left out.[^POS-57114]
- **The extension chooses the names.** Prisma's own packages use the name of the field or the index that a method serves, so that a reader can predict it.[^POS-46029] If two extensions give a model a method of the same name, this is an error.[^POS-43473]
- **The function goes only by what the extension itself has brought into the contract,** or by what every contract for this database has.[^POS-12041] The types are known in the whole program as soon as one file imports the extension. If it made a method for every `jsonb` column, for example, TypeScript would also show it on clients that don't have the extension.

[^POS-28016]: **POS-28016.** An extension must declare for a method under `using` whether it always filters and whether it always sorts, and must not declare a filter for one that filters only sometimes. *Applies to:* Every such method. An update or a delete needs a filter, so a wrong declaration would let one through that changes every row.
[^POS-57114]: **POS-57114.** A method under `using` that takes an object must itself refuse a field of it that is `undefined`. *Applies to:* Every such method on SQL databases, because a condition that is left out could make a query read or change rows that the caller didn't mean. The client itself refuses an argument that is `undefined`.
[^POS-46029]: **POS-46029.** An extension must choose the names of its methods under `using` itself. *Applies to:* Every such method. Prisma's own packages use the name of the field or the index that the method serves, as in `embedding_nearest`. A method for a whole table has no such name, and the package chooses one.
[^POS-43473]: **POS-43473.** If two extensions bring a function with the same name for the same type, Prisma ORM must refuse the combination and name both. *Applies to:* Query functions and aggregates, when a command loads the config and when the client starts. The same applies to two functions for lists, and if one of the two has no `self`. An aggregate and a query function of the same name are refused for any types, even if one extension brings both. Two methods under `using` with the same name for the same model are refused when the client starts, and are a type error when called. *Why:* [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function)
[^POS-12041]: **POS-12041.** The function that makes methods under `using` must go only by what the extension itself has brought into the contract, or by what every contract for this database has. *Applies to:* Every extension with such methods, because TypeScript would otherwise show them on clients that don't have the extension. If the methods make sense on only one database, their types must check for which database the contract is, because the types are known in the whole program. This isn't needed if they come only from fields with a codec of the extension itself, as for pgvector.

## A function such as `slugid()` works only for the codecs that the extension names

In `@onCreate(slugid())`, for example, the client generates the value of a field when it creates a record and the application gives none. `slugid` is the name for the models. The code behind it, which makes the value, is called a *generator* ([Generated values](../types-and-values/generated-values.md)). The extension says for which codecs the function can be used, and which generator it has for each.[^POS-54379] So `now()` can give a date in one form for one column, and in another form for the next.

[^POS-54379]: **POS-54379.** An extension must say for which codecs a function that generates values can be used, and which generator it has for each. *Applies to:* Every such function, so that `now()` can give a date in one form for one column and in another form for the next.

One package declares the function with its arguments, and any package can add its own codecs.[^POS-98000] So an extension with a new type for dates can make `now()` work for it. If two packages do this for the same function and the same codec, this is an error ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes,%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-94861]

[^POS-98000]: **POS-98000.** One package must declare a generator function with its arguments, and any package may then say which generator it stands for with its own codecs. *Applies to:* Every function that generates values, so whoever adds a type can make `now()` or `uuid()` work for it. *Why:* [Generated values](../types-and-values/generated-values.md#the-codec-of-a-field-decides-which-kind-of-value-now-generates)
[^POS-94861]: **POS-94861.** If two packages name a generator for the same function and the same codec, this must be an error. *Applies to:* Functions that generate values in the client.

## A migration operation brings its own checks for before and after it runs

An extension brings an operation of its own if the ordinary ones can't express a change.[^POS-28812] It has checks for before and after it runs, with [the same exceptions](../migrations/running.md#every-operation-is-checked-before-and-after) as other operations, and a class that says what it does to the data. It stands in the migration as finished statements.[^POS-28812] All names in it, such as that of an index, follow from its arguments, so it is the same on every machine ([ADR 116](../../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).[^POS-76107]

[^POS-28812]: **POS-28812.** A migration may contain operations that an extension brings, under the same rules as all others. *Applies to:* Every migration, the application's included, and every extension. The operations have a class and are written to `ops.json`. They have checks before and after, with the same exceptions as other operations: where the effect can't be checked reliably, the check afterwards can be weaker or missing, and a change of data whose author leaves out the query `check` has no checks at all. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Contract spaces](../migrations/contract-spaces.md#an-extension-is-changed-only-by-its-own-migrations)
[^POS-76107]: **POS-76107.** All names in a migration operation that an extension brings must follow from its arguments, so that it is the same on every machine. *Applies to:* Every such operation.

For work on each column of a type, the codec has the function `onFieldEvent` ([ADR 213](../../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)). On PostgreSQL and SQLite, it is called when a column with this codec is added, dropped or altered, but not if only the codec changes.[^POS-77863] It gets the old and the new column with their tables. The decision record has an example in full.

[^POS-77863]: **POS-77863.** Prisma ORM must call a function of an extension while it plans a migration whenever a column of the extension's type is added, dropped or altered. *Applies to:* PostgreSQL and SQLite, for codecs that have the function `onFieldEvent`, in the application's contract. It isn't called if only the codec of a column changes. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)

- **It can't wait for anything.** So it can't look into the database.[^POS-36897]
- **Its operations belong to the application's migration.**[^POS-49963] They come after those that change the structure, so a new column exists when they run.[^POS-93208] The extension's own migrations have run before, so its tables exist, too ([Contract spaces](../migrations/contract-spaces.md#extensions-come-first)).[^POS-71322]
- **Each has an id,** and the *signature* in the database records it.[^POS-41761] So Prisma ORM can tell whether this work was done there.

[^POS-36897]: **POS-36897.** The function of an extension that Prisma ORM calls for each column of its type must not wait for anything, so it can't look into the database. *Applies to:* The function `onFieldEvent` of a codec. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)
[^POS-49963]: **POS-49963.** The operations that an extension returns for a column of its type must become part of the application's migration. *Applies to:* Codecs with the function `onFieldEvent`. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)
[^POS-93208]: **POS-93208.** The operations that an extension returns for a column of its type must come after those that change the structure, so that a new column exists when they run. *Applies to:* Codecs with the function `onFieldEvent`. The extension's own migrations have run before the application's. *Why:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-add-migration-operations-when-a-column-of-its-type-changes)
[^POS-71322]: **POS-71322.** The contract spaces of extensions must be changed before that of the application. *Applies to:* `db migrate`, `db init` and `db update`, on every target. The schema of the application may refer to what an extension provides. *Why:* [Contract spaces](../migrations/contract-spaces.md#extensions-come-first)
[^POS-41761]: **POS-41761.** Each operation that an extension returns for a column of its type must have an id, which the contract signature records. *Applies to:* Codecs with the function `onFieldEvent`, so that Prisma ORM can tell whether the work was done in a database.

## An extension with tables has its own contract and migrations

It has a config, models from which `contract emit` writes its contract, and migrations that `migration plan` writes, or the author by hand if the contract describes nothing that can be planned ([ADR 212](../../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). Its descriptor then contains the contract, all migrations, and the statement of which contract is the newest. If a service creates the tables, as Supabase does, there are no migrations.[^POS-24936] Prisma ORM checks that these parts of the descriptor fit together, and refuses the extension if they don't.[^POS-42772][^POS-88416] The contract has to be the emitted `contract.json`, and not one that was built in memory, because only the file says in which version of the format it is written ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version,%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).[^POS-17366]

[^POS-24936]: **POS-24936.** The descriptor of an extension with tables must contain its contract, all its migrations, and the statement of which contract is the newest. *Applies to:* Every extension with a contract of its own. One whose tables a service creates has no migrations.
[^POS-42772]: **POS-42772.** Prisma ORM must refuse an extension whose contract, migrations and newest contract don't fit together. *Applies to:* Every extension with a contract of its own, when it is loaded.
[^POS-88416]: **POS-88416.** An extension whose stated hash doesn't match its newest contract must be refused when it is loaded. *Applies to:* Every extension with a contract space. *Why:* [Contract spaces](../migrations/contract-spaces.md#a-deploy-needs-only-the-repository)
[^POS-17366]: **POS-17366.** The contract that an extension brings must be the emitted `contract.json`, and Prisma ORM must refuse one that was built in memory. *Applies to:* Every extension with a contract of its own, because only the file states the version of its format.

With each migration, the extension should also ship the contract that is satisfied after it.[^POS-24668] The application's repository keeps these contracts, so the database can store the contract of each migration that has run. Without them, a project that requires this storage can't run the migrations that don't end at the newest contract ([ADR 344](../../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)).

[^POS-24668]: **POS-24668.** An extension should ship, with each of its migrations, the contract that is satisfied after it. *Applies to:* Every extension with migrations. Without it, a project that requires storing each contract in the database can't run the migrations that don't end at the newest contract.

Objects that a contract can't describe, such as functions of the database, are created by a migration. Such a migration has an id for what it provides, a *data invariant*, because the contract doesn't show it.[^POS-54113]

[^POS-54113]: **POS-54113.** A migration of an extension that creates something a contract can't describe must have an id for what it provides, a data invariant. *Applies to:* Every extension with migrations, for example for functions of the database.

What the application has to decide doesn't belong in the extension's contract.[^POS-96594] Above all, this is an addition to the server such as pgvector, which the application declares itself ([ADR 312](../../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity,%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)).

[^POS-96594]: **POS-96594.** What the application has to decide must not stand in the contract of an extension. *Applies to:* Every extension with a contract of its own. Above all, this is a PostgreSQL extension such as pgvector, which the application declares itself.

## An extension's advisor suggests improvements to the project

An *advisor* looks at the state of the project, such as its migrations, and suggests improvements, here for what the extension adds.[^POS-76787] It blocks nothing unless the team has chosen that ([ADR 101](../../../architecture%20docs/adrs/ADR%20101%20-%20Advisors%20Framework.md), [ADR 112](../../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).[^POS-90066]

[^POS-76787]: **POS-76787.** An extension may bring advisors, which look at the state of the project and suggest improvements for what the extension adds. *Applies to:* Every extension.
[^POS-90066]: **POS-90066.** An advisor must block nothing unless the team has chosen that. *Applies to:* Every advisor, also those of extensions.

## Importing and registering an extension has no side effects

An import only defines things.[^POS-87489] (TypeScript does learn from it which methods the extension has under `using`.) The network and the file system are also forbidden while the parts of an extension are registered with the client.[^POS-68969] And while a contract is emitted, a migration is planned or a query is written as SQL, the same input always has to give the same result.[^POS-97492] Otherwise the same models could give two contracts, and the same query two statements ([ADR 112](../../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).

[^POS-87489]: **POS-87489.** Importing an extension must have no side effects. *Applies to:* Every entry point of every extension. TypeScript learns from an import which methods the extension has under `using`.
[^POS-68969]: **POS-68969.** While the parts of an extension are registered, it must not use the network or the file system. *Applies to:* Every extension, in the commands and in the client. A codec may wait for a service when it converts a value.
[^POS-97492]: **POS-97492.** The same input must always give the same result in an extension. *Applies to:* What an extension does while a contract is emitted, a migration is planned or a query is written. Otherwise the same models could give two contracts, and the same query two statements. A function that generates an id is meant to give different values.

An extension must also cost little. Emitting a contract may take longer for a larger schema, but not because an extension has much code.[^POS-44187] Writing the SQL takes time in proportion to the size of the query.[^POS-52355] And the codecs stay within the small overhead that the [runtime](../runtime-and-middleware.md) allows itself for each query.[^POS-50895]

[^POS-44187]: **POS-44187.** Emitting a contract may take longer for a larger schema, but must not because an extension has much code. *Applies to:* Every extension.
[^POS-52355]: **POS-52355.** Writing the SQL for what an extension adds must take time in proportion to the size of the query. *Applies to:* Every extension.
[^POS-50895]: **POS-50895.** The time that a codec takes for the values of a result has to stay within what the runtime may add to a query. *Applies to:* Codecs that only calculate. One that waits for a service takes longer. *Why:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-doesnt-rely-on-the-drivers-library-and-leaves-the-sql-to-the-adapter)

An extension can't rely on being run by a hosted service. Such a service works from `contract.json`, and runs the code of an extension only if it has expressly decided to.[^POS-66730] Nor is it meant to allow arbitrary access to the network, or the cloning of repositories ([ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)).[^POS-89460]

[^POS-66730]: **POS-66730.** An extension can't rely on being run by a hosted service: the service works from `contract.json`, and runs the code of an extension only if it has expressly decided to. *Applies to:* Every hosted service that works with the contracts of its customers, such as one that checks queries or schemas. An application that is deployed to a host runs its extensions as usual.
[^POS-89460]: **POS-89460.** A hosted service that runs an extension isn't meant to allow it arbitrary access to the network, or the cloning of repositories. *Applies to:* Every hosted service that works with the contracts of its customers, such as one that checks queries or schemas.

The package contains only ES modules, and has no CommonJS dependencies, except the library for the database, such as `pg`.[^POS-79720]

[^POS-79720]: **POS-79720.** The package of an extension must contain only ES modules, and have no CommonJS dependencies. *Applies to:* Every extension, whoever publishes it. The exception is the library for the database, such as `pg`, which may be CommonJS: it is a peer dependency, and the application chooses it. *Why:* [Supported platforms](../supported-platforms.md#prisma-orm-is-published-only-as-es-modules-and-commonjs-isnt-supported)

## An extension lists Prisma ORM's packages as peer dependencies

It builds on those that it needs of `@prisma/orm-framework`, `@prisma/orm-toolchain`, and the packages of its family and target. One that works with every database, such as a cache, needs none for a family or a target. Outside of Prisma ORM's repository, an extension never uses a package named `@internal/…`, because these aren't published.[^POS-35551] It also doesn't name a package that applications import for their database, such as `@prisma/orm-postgres`.[^POS-93595] Others can publish such a package, too, and an extension should work with each. Only the one for Supabase names it, because it extends the client of that package. The extension lists the packages that it uses as *peer dependencies*: the package manager then doesn't install a copy for the extension, but uses that of the application.[^POS-31174]

[^POS-35551]: **POS-35551.** An extension must build on those of Prisma ORM's published platform packages that it needs, and never on a package named `@internal/…`. *Applies to:* Every extension outside of Prisma ORM's repository. The platform packages are `@prisma/orm-framework`, `@prisma/orm-toolchain`, and those of a family or a target. An extension that works with every database, such as a cache, needs none for a family or a target.
[^POS-93595]: **POS-93595.** An extension must not depend on a package that applications import for their database, such as `@prisma/orm-postgres`. *Applies to:* Every extension, because others can publish such a package, too, and the extension should work with each. The one for Supabase is the exception, because it extends the client of that package. *Why:* [Packages and layering](../packages-and-layering.md#an-extension-is-built-on-the-platform-packages)
[^POS-31174]: **POS-31174.** An extension must list the packages of Prisma ORM that it uses as peer dependencies. *Applies to:* Every extension, because Prisma ORM doesn't accept a value that a second copy of its packages has created.

With two copies, a value that one has created isn't accepted by the other. Prisma ORM would refuse the extension's own types, with a message that doesn't show the cause ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

The extension says which versions it accepts. For the extensions that Prisma publishes, the following rules are binding, except for development builds, which accept only the exact version of the same build. For the extensions of others, we recommend these rules. If an extension uses only what is Generally Available, it accepts all later releases of the same major version.[^POS-48633] So an application can update Prisma ORM and keep the extension as it is. If it uses a package that isn't finished, it accepts this package only within one minor version, because the next one may change it, as with `~8.3.0-ea.0`.[^POS-25242] An unfinished function in a finished package is different. An extension of somebody else should then accept the package only within one minor version, as with `~8.3.0`. Prisma's own extensions may use such a function only if it is on a list that we keep for the whole major version, and their range stays wide ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).[^POS-25242]

[^POS-48633]: **POS-48633.** An extension or a library integration that uses only what is Generally Available must accept all later releases of the same major version of Prisma ORM. *Applies to:* Every extension and library integration that Prisma publishes, from the release on that has everything it needs. The exception is a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. For those of others, it is a recommendation, because their maintainers decide. *Why:* [Library integrations](connecting-another-library.md#the-application-owns-the-librarys-models-and-their-tables), [Packages and layering](../packages-and-layering.md#all-packages-of-a-release-share-a-release-number-such-as-84)
[^POS-25242]: **POS-25242.** An extension or a library integration that uses a package which isn't Generally Available must accept this package only within one minor version. *Applies to:* Every extension and library integration that Prisma publishes, except a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. The range names the level, such as `~8.3.0-ea.0`, because `~8.3.0` accepts no version with such a suffix. For packages that are Generally Available, its range stays wide, because it may use an unfinished function of such a package only if the function is on a list that Prisma keeps. Within a major version, names are only added to this list, and those on it keep working. For those of others, all of this is a recommendation, except the list: if they use an unfinished function in a package that is Generally Available, the range for this package should be one such as `~8.3.0`, which still accepts 8.3.1. *Why:* [Library integrations](connecting-another-library.md#the-application-owns-the-librarys-models-and-their-tables)

For the extension's own version, we recommend the major and minor number of the first release of Prisma ORM with which it works, and the same suffixes as ours for what isn't finished, such as `-preview.0`.[^POS-76716] Once the extension is Generally Available, it breaks something only in a new major version.[^POS-21294] With these numbers, its author has to wait for the next major version of Prisma ORM to do so.

[^POS-76716]: **POS-76716.** The version of an extension should have the major and minor number of the first release of Prisma ORM with which it works, and Prisma's suffixes for what isn't finished, such as `-preview.0`. *Applies to:* Every extension that somebody other than Prisma publishes. It is a recommendation.
[^POS-21294]: **POS-21294.** An extension that is Generally Available must break something only in a new major version. *Applies to:* Every extension. With the recommended numbers, its author has to wait for the next major version of Prisma ORM.

## Prisma ORM never silently replaces an extension's function with its own

The names that Prisma ORM's functions have in release 8.0 are refused for a query function of an extension, and so are names that every object or promise in JavaScript has, such as `then`.[^POS-50626] An aggregate also can't have the name of one of the ORM client's own methods.[^POS-78653] The names in Prisma's own extensions, such as `cosineDistance`, aren't refused.[^POS-50626] These lists don't grow within the major version, because an update could otherwise break an extension that worked ([ADR 342](../../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)).[^POS-34457]

[^POS-50626]: **POS-50626.** Prisma ORM must refuse a query function of an extension that has the name of one of its own functions in release 8.0, or a name that every object or promise in JavaScript has. *Applies to:* Extensions for SQL databases. The names are those of the built-in functions, of the methods of a field, and of the functions and aggregates of all SQL targets in release 8.0, so `ilike` is refused on SQLite, too. The names of a SQL target that came later, or from somebody else, are refused only for the same type. The names in Prisma's own extensions, such as `cosineDistance`, aren't refused. An aggregate may have the name of one of the target's, such as `sum`, if it is for another type of input.
[^POS-78653]: **POS-78653.** Prisma ORM must refuse an aggregate of an extension that has the name of one of the ORM client's own methods in release 8.0, or a name that every object or promise in JavaScript has. *Applies to:* Extensions for SQL databases.
[^POS-34457]: **POS-34457.** The lists of names that Prisma ORM refuses for an extension must not grow within a major version. *Applies to:* The lists of release 8.0, for query functions and for aggregates.

If a later release adds a method of the ORM client with a name that an extension's aggregate already uses, existing queries still call the extension's, and the new method can't be reached in this application.[^POS-59886] If it adds a built-in function or a method of a field with the name of an extension's function, the extension's is called, too, in `fns` as on a field.[^POS-59886] The same applies if the support for the database adds an aggregate, and the extension's is an ordinary function.[^POS-59886] If the support for the database or one of Prisma's own extensions adds a function of this name for another type, both can be used: the user reaches the new one through a field of that type, and a call through `fns` with a plain value still calls the extension's.[^POS-59886]

[^POS-59886]: **POS-59886.** If a later release of Prisma ORM adds a function or a method with a name that an extension already uses, existing queries must still call the extension's. *Applies to:* SQL databases: built-in functions, methods of a field and of the ORM client, and an aggregate of the target if the extension's is an ordinary function. The same applies to a function that the target or one of Prisma's own extensions adds for another type: a call through `fns` whose first argument is a plain value still calls the extension's. The exception are names of the target or of Prisma's own extensions where neither can give way, such as two functions for the same type: the client then refuses to start (POS-40765).

In four cases, neither can give way. The client then refuses to start until the extension has renamed its own:[^POS-40765]

[^POS-40765]: **POS-40765.** If a later release adds a name to the target or to one of Prisma's own extensions where neither it nor the extension's can give way, the client must refuse to start until the extension has renamed its own. *Applies to:* SQL databases: two functions for the same type, two functions for lists, or a function without `self`; two aggregates for the same type of input; an aggregate beside a function of this name, except an aggregate of the target beside a function of the extension; and two methods under `using` for the same model. A command that loads the config refuses it, too, except for the methods under `using`.

- The support for the database, or one of Prisma's own extensions, adds a function for the same type as the extension's. The same applies to two functions for lists, and to a function without `self`.
- The extension's is an aggregate, such as `stddev`, and the support for the database, or one of Prisma's own extensions, adds an aggregate for the same type of input, or a function of this name.
- One of Prisma's own extensions adds an aggregate, and the extension's is a function.
- Both are methods under `using` for the same model.

An extension avoids this by putting its own name in front of its functions, as in `cipherstashEq`.[^POS-91747]

[^POS-91747]: **POS-91747.** An extension should put its own name in front of the names of its functions. *Applies to:* Every extension, as in `cipherstashEq`, so that no later release collides with them.

Prisma ORM's rule doesn't see which package an application had first.[^POS-41102] If a release has added a function to pgvector's package, for example, and the application only then adds an extension with the same name for another type, a call through `fns` changes if its first argument is a plain value: it now calls the function of the added extension, without an error. A call with a field as its first argument stays as it was.

[^POS-41102]: **POS-41102.** Which function a name means must not depend on which package an application had first, but on whether the name was Prisma's in release 8.0. *Applies to:* Calls through `fns` whose first argument is a plain value, on SQL databases. So such a call can change without an error if an application adds an extension with the same name later.

## Community packages should be named `prisma-orm-<name>` and list the keyword `prisma-orm-extension`

This is for packages that somebody other than Prisma publishes. A publisher with an npm scope uses `@scope/prisma-orm-<name>`, or only `@scope/prisma-orm` if the scope already says what the package is.[^POS-41667] The name is a recommendation, and helps people to recognize the package. It doesn't say which kind of package it is, because many do several things. Tools go by the keyword `prisma-orm-extension`, which each package lists ([ADR 308](../../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).[^POS-89454]

[^POS-41667]: **POS-41667.** A package for Prisma ORM should be named `prisma-orm-<name>`, or `@scope/prisma-orm-<name>` by a publisher with an npm scope. *Applies to:* Packages that somebody other than Prisma publishes, except one that provides only a driver for a database that Prisma ORM supports already. If the scope already says what the package is, `@scope/prisma-orm` is enough. *Why:* [Packages and layering](../packages-and-layering.md#all-packages-of-a-release-share-a-release-number-such-as-84)
[^POS-89454]: **POS-89454.** Tools must find packages for Prisma ORM by the keyword `prisma-orm-extension`, which each package lists, and not by its name. *Applies to:* Packages on npm that somebody other than Prisma publishes, and Prisma's own extensions, database packages and library integrations. A package that brings only a driver for a supported database isn't covered. *Why:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-interfaces-that-prisma-uses-for-its-own)

The *conformance kit* is meant to be a set of tests that Prisma publishes, so that authors can show that their package keeps to the design.[^POS-16982] For extensions, it is meant to check that they describe their part of the contract correctly and always in the same form, and, if they have codecs, that a value survives the way to the database and back. The author of an extension may then state one of three levels, L0, L1 or L2.[^POS-67317] The level depends on which of Prisma ORM's interfaces for extensions the package implements ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md), [ADR 112](../../../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).

[^POS-16982]: **POS-16982.** Prisma is meant to publish a set of tests, the conformance kit, with which authors can show that their package keeps to the design. *Applies to:* Extensions, adapters and other packages. For extensions, it is meant to check that they describe their part of the contract correctly and always in the same form, and, if they have codecs, that a value survives the way to the database and back.
[^POS-67317]: **POS-67317.** The author of an extension may state one of three levels, L0, L1 or L2, by which of Prisma ORM's interfaces for extensions the package implements. *Applies to:* Extensions that pass the conformance kit, once it exists.
