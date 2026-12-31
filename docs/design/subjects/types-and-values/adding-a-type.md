---
type: Subject Page
title: "Adding a type"
description: "What a target or an extension brings to add a type: the data type, its codecs, the name in the source and the traits, and what a codec may and may not do. Also how a column type can be used that Prisma ORM doesn't know. For example: a codec never relies on what the library of a driver makes of a value. The code to write is in the reference \"Codec authoring guide\"."
x-presents: [POS-87037]
x-belongs-to: /design/subjects/types-and-values.md
---

# Adding a type

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

Suppose that a team wants to work with circles, for which PostgreSQL has the type `circle`, and that neither the PostgreSQL target nor an extension knows this type. Somebody then writes an extension that describes it. Nothing in Prisma ORM itself has to change, because all its parts work with any type that is described in this way.[^POS-32646] How the code looks is in the [Codec authoring guide](../../../reference/codec-authoring-guide.md).

[^POS-32646]: **POS-32646.** Somebody must be able to add a type without a change to Prisma ORM. *Applies to:* Every type that a target or an extension describes.

## An extension describes a type once, for all parts of Prisma ORM

The same applies to a *target*, the package that supports one database. A description has up to four parts ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)):[^POS-44741]

[^POS-44741]: **POS-44741.** A target or an extension must describe a type only once, for all parts of Prisma ORM. *Applies to:* Every type: the data type, its codecs, its name for the source, and its tag if it needs one. *Why:* [Writing an extension](../extensions/writing-an-extension.md#adding-a-type-takes-a-data-type-codecs-and-a-name-such-as-pgvectorvector)

- **The data type:** the names that the database has for it, its parameters with their limits, which values there are, their form in the contract, and the casts from other types.
- **One codec or more:** each converts the values into one kind of value for the application, and into what the driver exchanges with the database.
- **The name for the source,** such as `pgvector.Vector`, with its arguments. The same description serves the Prisma schema and TypeScript, so a type has the same name in both ([ADR 241](../../../architecture%20docs/adrs/ADR%20241%20-%20Scalar%20types%20use%20the%20authoring%20type-constructor%20channel.md)).[^POS-76362]
- **How values are written in a Prisma schema,** if the type needs a tag of its own.

[^POS-76362]: **POS-76362.** A type must have the same name in a Prisma schema and in TypeScript. *Applies to:* Every type of a target or an extension that can be written in both. In TypeScript, it is a function. A type whose codec has parameters of its own, such as the schema of arktype, can be written only in TypeScript. *Why:* [Types and values](../types-and-values.md#a-convenience-type-such-as-datetime-names-the-kind-of-value-and-not-the-column-type)

An extension brings only a codec, and no data type, if its values belong to a data type that Prisma ORM already has, and are stored in the column type of this data type.[^POS-38282] The extension for arktype, a library that checks values against a schema, does this: its values are JSON documents, and it stores them as `jsonb`. A column type without a data type needs one of its own, even if its values look like those of another, as with `citext`, whose values are text. So do values of another kind that are stored in a known column type, as a duration is stored as text.[^POS-38282]

[^POS-38282]: **POS-38282.** An extension must bring only a codec, and no data type, if its values are values of a data type that Prisma ORM already has, and are stored in the column type of this data type. *Applies to:* Every extension, such as the one for arktype, whose values are JSON documents of the type `jsonb`. A column type that has no data type yet needs one, even if its values look like those of another, such as `citext`. If the values are of another kind and are only stored in a known column type, such as a duration as text, the extension brings a data type that is stored as the known one.

When the packages of an application are loaded together, Prisma ORM checks that they fit. A codec for a data type that nobody has described is an error, and so are two types with the same name.[^POS-14514][^POS-58262] The message names the package. So a mistake shows there, and not in the first query.

[^POS-14514]: **POS-14514.** When the packages of an application are loaded together, Prisma ORM must refuse a codec for a data type that nobody has described, and name the package. *Applies to:* Every target and extension, so a mistake shows there and not in the first query.
[^POS-58262]: **POS-58262.** If two packages bring a type with the same name, this must be an error, and none may replace the other. *Applies to:* Every type of a target or an extension. *Why:* [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions-and-not-from-the-core)

Conformance tests exist for codecs. They check, for example, that a value is the same after its way into a database and back ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md), [ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-82203]

[^POS-82203]: **POS-82203.** Conformance tests must check for a codec that a value is the same after its way into a database and back. *Applies to:* Codecs of targets and extensions whose authors run these tests.

## A codec says which operators queries may offer for its type

It declares this with *traits*. There are five, and each brings certain operators:[^POS-68410]

[^POS-68410]: **POS-68410.** There must be exactly five traits that bring built-in operators: `equality`, `order`, `boolean`, `numeric` and `textual`. *Applies to:* Every codec. A package can't add another trait that brings a built-in operator. An extension can give its codecs traits of its own, with its name in front, such as `cipherstash:equality`, which only its own functions use.

| Trait | What the values allow | Operators |
| --- | --- | --- |
| `equality` | comparing two of them for equality | `eq`, `neq` |
| `order` | ordering them | `gt`, `lt`, `gte`, `lte`, and sorting with `asc` and `desc` |
| `boolean` | using them as a condition | in `where` and `having`, and with `and`, `or` and `not` |
| `numeric` | calculating with them | arithmetic, and `sum` and `avg` where the target declares them for the type |
| `textual` | treating them as text | `like`, `ilike` and other functions for text |

A type without `equality` thus can't be filtered with `eq`, and no enum can have it.[^POS-23116] A codec usually declares several traits: a number has `equality`, `order` and `numeric`. A codec without traits has only the functions that are registered for it.[^POS-39212] These don't depend on traits.

[^POS-23116]: **POS-23116.** A type whose codec lacks the trait `equality` must offer neither `eq` nor `neq`, and no enum can have it. *Applies to:* Every codec.
[^POS-39212]: **POS-39212.** Queries must offer an operator that needs a trait only for a field whose codec declares this trait, and not by a list of types. *Applies to:* The built-in operators of the ORM client and the query builder, on SQL databases and on MongoDB. Functions that are registered for a certain codec don't depend on traits. *Why:* [Writing an extension](../extensions/writing-an-extension.md#adding-a-type-takes-a-data-type-codecs-and-a-name-such-as-pgvectorvector), [Types and values](../types-and-values.md#the-codec-of-a-field-determines-its-typescript-type-and-its-operators)

A trait is a promise.[^POS-71314] A codec for PostgreSQL may only declare `textual`, for example, if PostgreSQL accepts the column wherever it expects text, also in a text search and in its index. An application can't add a trait to a codec from another package.[^POS-36218] It writes a codec of its own instead. The set of five is fixed, too ([ADR 202](../../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md), [ADR 203](../../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md)).

[^POS-71314]: **POS-71314.** A codec may declare a trait only if the database accepts the column wherever the operators of this trait need it. *Applies to:* Every codec. On PostgreSQL, `textual` includes a text search and its index.
[^POS-36218]: **POS-36218.** An application must not be able to add a trait to a codec from another package: it writes a codec of its own instead. *Applies to:* Every codec.

A trait isn't a *capability*.[^POS-37838] A capability depends on the version of the database or on the connection. What can be done with a number doesn't.

[^POS-37838]: **POS-37838.** A trait must not depend on the version of the database or on the connection. *Applies to:* Every trait. What depends on these is a capability.

## A codec doesn't rely on the driver's library, and leaves the SQL to the adapter

These rules make it possible to exchange a driver, and to rely on every type in the same way ([ADR 155](../../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)):

- **It reads what the driver passes on,** and on SQL databases never expects that the driver's library has parsed it.[^POS-87037] On PostgreSQL, that is the text that the server prints, or bytes.
- **It leaves the SQL to the adapter.**[^POS-22232] On PostgreSQL, the *adapter*, which writes the SQL, decides by the data type whether a parameter needs a cast, such as `$1::vector`.[^POS-26275] The author of a type has nothing to set for this.[^POS-26275]
- **On SQL databases, it always gives the driver the same kind of value.**[^POS-28156] This is usually text, or bytes. It doesn't change between the two from value to value.
- **It refuses what its application value can't represent.**[^POS-51538] A codec that reads integers as a JavaScript `number` refuses one beyond 2^53 − 1, and a codec for a JavaScript `Date` refuses `infinity`. Digits below a millisecond are an exception: a codec for a JavaScript `Date` refuses them in a default, but drops them when it reads a row ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md), [ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-85659]
- **It gives the same value for a row and for the contract.**[^POS-57968] A default or a value of an enum in the contract is read as what a query would return for it.
- **On SQL databases, it says how its values are written into JSON,** because `include` can load rows as JSON.[^POS-80601] The value there must be one that the codec reads like that of an ordinary row. There is no default for this, because an omission would go unnoticed until it changes a value.[^POS-80601]
- **It says which JSON type it writes,** if it is for PostgreSQL.[^POS-84902] Without this, a field of a value object can't have its type, because the check of the value object needs to know it ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).

[^POS-87037]: **POS-87037.** A codec must never rely on what the driver's library makes of a value. *Applies to:* Codecs for SQL databases, so that a driver can be exchanged. On PostgreSQL, a codec reads the text that the server prints, or bytes. On MongoDB, codecs read the BSON values that the driver gives. *Why:* [Types and values: Types and values](../types-and-values.md#types-and-values), [Types and values: The codec converts each value on its way to the database and back](../types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)
[^POS-22232]: **POS-22232.** A codec must not write SQL text into a query: it only converts values, and the adapter writes the statement. *Applies to:* Codecs for SQL databases. A codec describes as an expression, and not as text, how its values are written into JSON, and on MySQL and MariaDB also a cast that its parameter needs. The rule is about queries: the operations that a codec's function `onFieldEvent` returns for a migration may contain SQL.
[^POS-26275]: **POS-26275.** The adapter must decide by itself where a statement needs a cast, and the author of a type must have nothing to set for this. *Applies to:* PostgreSQL. Its adapter casts a parameter unless its type is one that PostgreSQL recognizes reliably, and casts a list. The exception is a value for a raw column, also a list, which never gets a cast, because a cast could cut it. *Why:* [Target descriptor, adapter and driver in detail](../databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)
[^POS-28156]: **POS-28156.** A codec must always give the driver the same kind of value, and not change it from value to value. *Applies to:* Codecs for SQL databases. It is usually text, or bytes, and for some types a number, a boolean or a `bigint`. `null` stays `null`. The codec of raw columns is an exception, because it passes each value on as it is.
[^POS-51538]: **POS-51538.** A codec must refuse a value that its application value can't represent. *Applies to:* Every codec. One that reads integers as a JavaScript `number`, for example, refuses an integer beyond 2^53 − 1. There are two exceptions. A codec for a JavaScript `Date` refuses digits below a millisecond in a default, but drops them when it reads a row. And numbers inside a JSON document become a JavaScript `number`, which can round them.
[^POS-85659]: **POS-85659.** A codec for a JavaScript `Date` must drop digits below a millisecond when it reads a row. *Applies to:* Columns that store more than three digits after the second. A default with such digits is refused. *Why:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-57968]: **POS-57968.** A codec must read a default or an enum's value in the contract as what a query would return for it. *Applies to:* Every codec.
[^POS-80601]: **POS-80601.** A codec must say how the database writes its values into JSON, in a form that the codec reads like that of an ordinary row. *Applies to:* Codecs for SQL databases, because `include` can load rows as JSON. There is no default for this, because an omission would go unnoticed until it changes a value. *Why:* [Types and values](../types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)
[^POS-84902]: **POS-84902.** A codec for PostgreSQL has to say which JSON type it writes, or a field of a value object can't have its type. *Applies to:* PostgreSQL, because the check constraint of the value object needs to know it.

Whether a value or a parameter is valid for the type at all is checked by the data type.[^POS-53637] `numeric(10,2)` refuses a third digit after the point, and `vector(3)` a fourth number. A codec checks only parameters that it has for itself.[^POS-53637] An example is the schema in the type that the extension for the library arktype brings. Such a parameter can be set only in a TypeScript contract, and not in a Prisma schema.[^POS-52360]

[^POS-53637]: **POS-53637.** The data type must check whether a value or a parameter is valid for the type, and a codec only the parameters that it has for itself. *Applies to:* Every type, so `numeric(10,2)` refuses a third digit after the point in a default. A codec also refuses a value that its application value can't represent, or that its database can't store, such as `NaN` on SQLite.
[^POS-52360]: **POS-52360.** A parameter that a codec has for itself can be set only in a TypeScript contract. *Applies to:* Every such parameter, such as the schema in the type of the extension for arktype.

The TypeScript type can depend on the parameters: `Vector(1536)` is read as `Vector<1536>` ([ADR 186](../../../architecture%20docs/adrs/ADR%20186%20-%20Codec-dispatched%20type%20rendering.md)).[^POS-12493]

[^POS-12493]: **POS-12493.** The TypeScript type of a value may depend on the parameters of its type. *Applies to:* Every codec, such as `Vector<1536>` for `Vector(1536)`.

A codec runs for each value of a result. The time that it takes has to stay within what the runtime may add to a query.[^POS-50895]

[^POS-50895]: **POS-50895.** The time that a codec takes for the values of a result has to stay within what the runtime may add to a query. *Applies to:* Codecs that only calculate. One that waits for a service takes longer. *Why:* [Writing an extension](../extensions/writing-an-extension.md#importing-and-registering-an-extension-has-no-side-effects)

## A codec can be asynchronous, for example to fetch an encryption key

For an encrypted column, a codec asks a service for the key. It returns a promise, and the application still gets the finished value.[^POS-62699] Only the two conversions for queries can wait.[^POS-37157] Reading a contract and creating a client never do ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)).

[^POS-62699]: **POS-62699.** A codec may wait for something, such as a key from a service, and the application must still get finished values in its rows. *Applies to:* The two conversions for queries, on every database. *Why:* [Types and values](../types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)
[^POS-37157]: **POS-37157.** Reading a contract and creating a client must never wait for a codec. *Applies to:* Every codec: only the two conversions for queries can wait.

Most codecs only calculate, and a promise for each value of a large result would cost time. On SQL databases, such a codec can therefore offer a direct way that needs none.[^POS-52550] If somebody builds on this codec and replaces only the way with a promise, Prisma ORM uses the replacement, and not the direct way of the original.[^POS-72792] Values in a list always go the way with a promise ([ADR 362](../../../architecture%20docs/adrs/ADR%20362%20-%20A%20SQL%20codec%20that%20never%20waits%20is%20used%20without%20a%20promise.md)).

[^POS-52550]: **POS-52550.** A codec that never waits may offer a direct way without a promise, which Prisma ORM then uses. *Applies to:* Codecs for SQL databases. Values in a list always go the way with a promise.
[^POS-72792]: **POS-72792.** If somebody builds on a codec and replaces only its way with a promise, Prisma ORM must use the replacement, and not the direct way of the original. *Applies to:* Codecs for SQL databases.

If the application cancels a query, the query fails at the next moment at which the runtime looks at the signal, for example while a codec waits.[^POS-49006] A statement that was already sent isn't cancelled in the database by this, unless it is a read whose rows the driver is still fetching while the application reads them.[^POS-64488] The codec gets the same signal, and should pass it on to the service that it calls.[^POS-49118] If it doesn't, its work goes on in the background, and nobody uses the result. On SQL databases, a codec also learns which column it reads.[^POS-10087] It doesn't learn this for a computed value, or for a value in rows that `include` has loaded ([ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)).

[^POS-49006]: **POS-49006.** If a query is aborted by its `AbortSignal`, it must fail for the application at the next moment at which the runtime looks at the signal. *Applies to:* Every query to which a signal was given. On SQL databases, these moments are before any work, while the hook `beforeEncode` is working, while codecs convert values, and between two rows. On MongoDB, they are before any work, while `beforeEncode` is working, and while codecs convert the parameters. While the runtime waits for the database, it doesn't look, so an `execute` that was already sent still gives its result. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-application-reads-the-rows-of-a-result-one-by-one-or-all-at-once)
[^POS-64488]: **POS-64488.** Aborting a query by its `AbortSignal` doesn't cancel a statement that was already sent to the database. *Applies to:* Every query to which a signal was given, on every database. So a write that was aborted may still be stored, even if the application gets an error. The exception is a read whose rows the driver fetches while the application reads them, as with `cursor` on PostgreSQL or `stream` on MySQL and MariaDB: if it is aborted between two rows, the driver ends it, as when the application leaves the loop early. An `INSERT`, `UPDATE` or `DELETE` that returns rows still runs to its end. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-application-reads-the-rows-of-a-result-one-by-one-or-all-at-once)
[^POS-49118]: **POS-49118.** A codec should pass on the signal with which the application can cancel a query to the service that it calls. *Applies to:* Every codec that calls a service. Otherwise its work goes on in the background, and nobody uses the result.
[^POS-10087]: **POS-10087.** A codec must be told which column it reads. *Applies to:* SQL databases, when a value is read and not when one is written. It isn't told for a computed value, or for a value in rows that `include` has loaded.

## A list of values uses the codec of its elements

PostgreSQL sends an array as one text. The PostgreSQL target divides this text, and the codec reads each element as it reads a single value.[^POS-61025] So a list of an enum is read in the same way as a list of texts. The contract has no lists inside lists ([ADR 251](../../../architecture%20docs/adrs/ADR%20251%20-%20Target-owned%20Postgres%20list%20framing.md)).[^POS-43935]

[^POS-61025]: **POS-61025.** The codec of the elements must read and write each value of a list, and the target must divide the text of the array. *Applies to:* Lists on PostgreSQL, so an author of a type needs nothing of their own for lists.
[^POS-43935]: **POS-43935.** The contract must have no lists inside lists. *Applies to:* Every contract.

## A codec can add migration operations when a column of its type changes

An extension for encryption may have to register each column that can be searched. It can't do this in a migration of its own, because the columns belong to the application. So on PostgreSQL and SQLite, a codec can have a function that is called while a migration is planned, when a column with this codec is added, dropped or altered.[^POS-77863] It isn't called if only the codec of a column changes.[^POS-77863] It returns operations, which come after those that change the tables, in a fixed order.[^POS-93208] `migration plan` writes them into the application's migration, where the team reviews them.[^POS-49963] The function can't read the database ([ADR 213](../../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)).[^POS-36897]

[^POS-77863]: **POS-77863.** Prisma ORM must call a function of an extension while it plans a migration whenever a column of the extension's type is added, dropped or altered. *Applies to:* PostgreSQL and SQLite, for codecs that have the function `onFieldEvent`, in the application's contract. It isn't called if only the codec of a column changes. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Writing an extension](../extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs)
[^POS-93208]: **POS-93208.** The operations that an extension returns for a column of its type must come after those that change the structure, so that a new column exists when they run. *Applies to:* Codecs with the function `onFieldEvent`. The extension's own migrations have run before the application's. *Why:* [Writing an extension](../extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs)
[^POS-49963]: **POS-49963.** The operations that an extension returns for a column of its type must become part of the application's migration. *Applies to:* Codecs with the function `onFieldEvent`. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Writing an extension](../extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs)
[^POS-36897]: **POS-36897.** The function of an extension that Prisma ORM calls for each column of its type must not wait for anything, so it can't look into the database. *Applies to:* The function `onFieldEvent` of a codec. *Why:* [Extensions](../extensions.md#migration-plan-writes-the-migration-for-an-extensions-types-and-indexes), [Writing an extension](../extensions/writing-an-extension.md#a-migration-operation-brings-its-own-checks-for-before-and-after-it-runs)

## With `Raw`, the team can use a column type that no package knows

It writes `Raw` with the name that the database itself prints for the type:[^POS-38374]

[^POS-38374]: **POS-38374.** A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column. *Applies to:* SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet. *Why:* [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions-and-not-from-the-core)

```prisma
model Shop {
  id   Int                @id @default(autoincrement())
  area Raw(sql`circle`)
}
```

Such a column is called a *raw column*. The contract stores the name of its type. A migration writes it as it stands, and `db verify` compares it with what the database reports.[^POS-39479] This is why it has to be the name in the form of the database: `integer`, and not `int4`. A text that isn't a single type name is refused.[^POS-82129] But Prisma ORM accepts another name of the type at first, because it can't ask a database when the contract is emitted.[^POS-55684] The check after the migration then finds the difference, and the migration fails. `db verify` names the text to write.

[^POS-39479]: **POS-39479.** A migration must write the type of a raw column as it stands, and `db verify` must compare it as text with what the database reports. *Applies to:* Every raw column.
[^POS-82129]: **POS-82129.** Prisma ORM must refuse the text in `Raw` if it doesn't have the form of a single type name. *Applies to:* Every contract source, also the schema of a Prisma 7 project with `Unsupported`. The name can have a schema before it, parameters in parentheses, and one `[]` at the end. Only the form is checked, not whether the type exists.
[^POS-55684]: **POS-55684.** If the type of a raw column is a type name but not in the form that the database prints, `contract emit` must accept it, and the check after the migration must fail. *Applies to:* Every raw column, such as `int4` instead of `integer` on PostgreSQL. `db verify` names the text to write. On SQLite, this can't happen in a table that a migration creates, because SQLite reports the type as the migration has written it.

The values come as the database gives them, as text on PostgreSQL.[^POS-64506] A default has to be written with `sql`.[^POS-15195] The team may also use `Raw` for a type that a package does know.[^POS-35383] Nothing refuses this, because the column can be verified in any case.

[^POS-64506]: **POS-64506.** The values of a raw column must be passed through as the driver gives them, with the type `unknown`, and the ORM client must not offer to filter or sort by them. *Applies to:* Every column with the type `Raw`. A raw SQL query can filter and sort by it. *Why:* [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions-and-not-from-the-core)
[^POS-15195]: **POS-15195.** The default of a raw column must be written with the tag `sql`. *Applies to:* Every raw column in a contract source for Prisma 8. In the schema of a Prisma 7 project, it is written with `dbgenerated("…")`.
[^POS-35383]: **POS-35383.** A team may use `Raw` also for a type that a package knows, and Prisma ORM must not refuse it. *Applies to:* Every raw column, because the column can be verified in any case.

Raw columns exist so that a project with such a column can use Prisma ORM at all. Prisma 7 calls these types `Unsupported`. Prisma 8 reads such a field as a raw column that the model doesn't show, because the client of Prisma 7 didn't show it either ([ADR 273](../../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).[^POS-75301]

[^POS-75301]: **POS-75301.** A field that a Prisma 7 schema types with `Unsupported` must become a raw column that the model doesn't show. *Applies to:* The schema of a Prisma 7 project as a contract source.
