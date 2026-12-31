---
type: Subject Page
title: "Adding a type"
description: "What a target or an extension brings to add a type: the data type, its codecs, the name in the contract source and the traits, what a codec may and may not do, how types are named, and what can never be changed. Also how a column type can be used that Prisma ORM doesn't know. For example: a codec never relies on what the library of a driver makes of a value. The code to write is in the reference \"Codec authoring guide\"."
x-presents: [POS-87037]
x-belongs-to: /design/subjects/types-and-values.md
---

# Adding a type

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

A type that neither the target of a database nor an extension knows is added by an extension that describes it, or is used as it is, with `Raw`. Which of the two is right depends on what the application wants to do with its values. PostgreSQL has a type `circle`, for example. If the column only has to exist, and raw SQL is enough to work with its values, `Raw` does it without an extension. If the ORM client is to filter or sort by circles, or if they are to have a TypeScript type, somebody writes an extension that describes the type. Nothing in Prisma ORM itself has to change, because all its parts work with any type that is described in this way.[^POS-32646] How the code looks is in the [Codec authoring guide](../../../reference/codec-authoring-guide.md).

[^POS-32646]: **POS-32646.** Somebody must be able to add a type without a change to Prisma ORM. *Scope:* Every type that a target or an extension describes.

## `Raw` is for a column type that Prisma ORM doesn't know

For a column type that neither the target of the database nor an extension knows, the team writes `Raw` with the name that the database itself prints for the type:[^POS-38374]

[^POS-38374]: **POS-38374.** A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column. *Scope:* SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet. *Explained in:* [Glossary](../../glossary.md#raw-column), [Principles](../../principles.md#high-level-abstractions-must-have-escape-hatches), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions), [Choosing a type: `Raw` is for a column type that Prisma ORM doesn't know](choosing-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know), [Choosing a type: Each database has its own column types and arguments](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)

```prisma
model Shop {
  id   Int                @id @default(autoincrement())
  area Raw(sql`circle`)
}
```

Such a column is called a *raw column*. The contract stores the name of its type. A migration writes it as it stands, and `db verify` compares it with what the database reports.[^POS-39479] This is why it has to be the name in the form of the database: `integer`, and not `int4`. A text that isn't a single type name is refused.[^POS-82129] But Prisma ORM accepts another name of the type at first, because it can't ask a database when the contract is emitted.[^POS-55684] The check after the migration then finds the difference, and the migration fails. `db verify` names the text to write.

[^POS-39479]: **POS-39479.** A migration must write the type of a raw column as it stands, and `db verify` must compare it as text with what the database reports. *Scope:* Every raw column.
[^POS-82129]: **POS-82129.** Prisma ORM must refuse the text in `Raw` if it doesn't have the form of a single type name. *Scope:* Every contract source, also the schema of a Prisma 7 project with `Unsupported`. The name can have a schema before it, parameters in parentheses, and one `[]` at the end. Only the form is checked, not whether the type exists. *Explained in:* [Choosing a type](choosing-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)
[^POS-55684]: **POS-55684.** If the type of a raw column is a type name but not in the form that the database prints, `contract emit` must accept it, and the check after the migration must fail. *Scope:* Every raw column, such as `int4` instead of `integer` on PostgreSQL. `db verify` names the text to write. On SQLite, this can't happen in a table that a migration creates, because SQLite reports the type as the migration has written it. *Explained in:* [Choosing a type](choosing-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)

The values come as the database gives them, as text on PostgreSQL.[^POS-64506] A default has to be written with `sql`.[^POS-15195] The team may also use `Raw` for a type that the target or an extension does know.[^POS-35383] Nothing refuses this, because the column can be verified in any case.

[^POS-64506]: **POS-64506.** The values of a raw column must be passed through as the driver gives them, with the type `unknown`, and the ORM client must not offer to filter or sort by them. *Scope:* Every column with the type `Raw`. A raw SQL query can filter and sort by it. *Explained in:* [Glossary](../../glossary.md#raw-column), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions), [Choosing a type](choosing-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)
[^POS-15195]: **POS-15195.** The default of a raw column must be written with the tag `sql`. *Scope:* Every raw column in a contract source for Prisma 8. In the schema of a Prisma 7 project, it is written with `dbgenerated("…")`.
[^POS-35383]: **POS-35383.** A team may use `Raw` also for a type that a package knows, and Prisma ORM must not refuse it. *Scope:* Every raw column, because the column can be verified in any case.

Raw columns exist so that a project with such a column can use Prisma ORM at all. Prisma 7 calls these types `Unsupported`. Prisma 8 reads such a field as a raw column that the model doesn't show, because the client of Prisma 7 didn't show it either ([ADR 273](../../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).[^POS-75301]

[^POS-75301]: **POS-75301.** A field that a Prisma 7 schema types with `Unsupported` must become a raw column that the model doesn't show. *Scope:* The schema of a Prisma 7 project as a contract source.

## An extension describes a type once, for all parts of Prisma ORM

A description of a type has up to four parts. It comes from an extension, or from a *target*, the package that supports one database ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)):[^POS-44741]

[^POS-44741]: **POS-44741.** A target or an extension must describe a type only once, for all parts of Prisma ORM. *Scope:* Every type: the data type, its codecs, its name for the source, and its tag if it needs one. *Explained in:* [Writing an extension](../extensions/writing-an-extension.md#writing-an-extension)

- **The data type:** the names that the database has for it, its parameters with their limits, which values there are, their form in the contract, and the casts from other types.
- **One codec or more:** each converts the values into one kind of value for the application, and into what the driver exchanges with the database.
- **The name for the contract source,** such as `pgvector.Vector`, with its arguments. An extension can also offer an *alias*, a short name for a type with fixed arguments, which can include a function that generates the value.[^POS-48120] The same description serves the Prisma schema and TypeScript, so a type has the same name in both ([ADR 241](../../../architecture%20docs/adrs/ADR%20241%20-%20Scalar%20types%20use%20the%20authoring%20type-constructor%20channel.md)).[^POS-76362]
- **How values are written in a Prisma schema,** if the type needs a tag of its own.

[^POS-48120]: **POS-48120.** An extension may offer an alias, a short name for a type with fixed arguments, which can include functions with which the client generates the value. *Scope:* Every extension that adds types. Such an alias takes no arguments, and can't contain a default of the database, `@id` or `@unique`. An alias that a team defines itself can contain `@default`.
[^POS-76362]: **POS-76362.** A type must have the same name in a Prisma schema and in TypeScript. *Scope:* Every type of a target or an extension that can be written in both. In TypeScript, it is a function. A type whose codec has parameters of its own, such as the schema of arktype, can be written only in TypeScript. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)

An extension brings only a codec, and no data type, if its values belong to a data type that Prisma ORM already has, and are stored in the column type of this data type.[^POS-38282] The extension for arktype, a library that checks values against a schema, does this: its values are JSON documents, and it stores them as `jsonb`. A column type without a data type needs one of its own, even if its values look like those of another, as with `citext`, whose values are text. So do values of another kind that are stored in a known column type, as a duration is stored as text.[^POS-38282]

[^POS-38282]: **POS-38282.** An extension must bring only a codec, and no data type, if its values are values of a data type that Prisma ORM already has, and are stored in the column type of this data type. *Scope:* Every extension, such as the one for arktype, whose values are JSON documents of the type `jsonb`. A column type that has no data type yet needs one, even if its values look like those of another, such as `citext`. If the values are of another kind and are only stored in a known column type, such as a duration as text, the extension brings a data type that is stored as the known one. *Explained in:* [Enums, lists and structured data](enums-and-structured-data.md#the-arktype-extension-checks-json-against-a-schema-on-each-read)

When the packages of an application are loaded together, Prisma ORM checks that they fit. A codec for a data type that nobody has described is an error, and so are two types with the same name.[^POS-14514][^POS-58262] The message names the package. So a mistake shows there, and not in the first query.

[^POS-14514]: **POS-14514.** When the packages of an application are loaded together, Prisma ORM must refuse a codec for a data type that nobody has described, and name the package. *Scope:* Every target and extension, so a mistake shows there and not in the first query.
[^POS-58262]: **POS-58262.** If two packages bring a type with the same name, this must be an error, and none may replace the other. *Scope:* Every type of a target or an extension. *Explained in:* [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions)

Conformance tests exist for codecs. They check, for example, that a value is the same after its way into a database and back ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md), [ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-82203]

[^POS-82203]: **POS-82203.** Conformance tests must check for a codec that a value is the same after its way into a database and back. *Scope:* Codecs of targets and extensions whose authors run these tests.

## The contract lists each column's data type and codec

Beside the codec of each column, the contract lists its data type, such as `pg/numeric`, so that a tool can read it without any of the packages. The data type says how a value is stored, and the codec converts it for the application. On a given database, each codec belongs to one data type, so the contract could leave the data type out.[^POS-63389] It is there for two reasons. The storage hash covers the type of the column in this way.[^POS-56881] And a tool that has none of the packages can still read it. `contract emit` writes it, and the team never does.[^POS-84242] If the two don't match in a contract, for example because somebody has edited it, the commands of Prisma ORM refuse to load it.[^POS-17292] The same applies to a default that its type doesn't hold.[^POS-74581]

[^POS-63389]: **POS-63389.** On a given database, each codec must belong to exactly one data type. *Scope:* Every codec. For a codec that several SQL databases share, such as `sql/varchar@1`, each target names its own data type.
[^POS-56881]: **POS-56881.** The contract must state the data type of a column although it follows from the codec, so that the storage hash covers it and a tool without the packages can read it. *Scope:* Every column of a SQL contract.
[^POS-84242]: **POS-84242.** `contract emit` must write the data type of a column, and the team never does. *Scope:* Every column of a SQL contract.
[^POS-17292]: **POS-17292.** The commands must refuse to load a contract in which the data type of a column doesn't match its codec. *Scope:* SQL contracts, for example if somebody has edited the file.
[^POS-74581]: **POS-74581.** The commands must refuse to load a contract with a default that the data type of its column doesn't hold, and name the column. *Scope:* SQL contracts, for defaults that are values, for example if somebody has edited the file.

`db verify` also goes by the data type when it compares a column with the contract. The database may call the type `integer` and the migration `int4`: both are names of the same data type, so there is no difference.[^POS-84421] A type that is stored as another one, such as `DateTime` on SQLite, is compared as that one.[^POS-84421] If the database reports a type that neither the target nor an extension knows for a column of the contract, `db verify` reports a difference that contains its name. If the column is a raw column with this name, there is no difference.[^POS-42316]

[^POS-84421]: **POS-84421.** `db verify` and migrations must compare the type of a column by the data type as which it is stored, its parameters and whether it is a list, and not by the name that the database prints. *Scope:* SQL databases. A type that is stored as another one is compared as that one: a `DateTime` on SQLite as `text`, for example. A raw column is the exception, which is compared by its text.
[^POS-42316]: **POS-42316.** If the database reports a type that no package knows for a column of the contract, `db verify` must report a difference that contains its name. *Scope:* SQL databases. If the column is a raw column with this name, there is no difference. Columns that the contract doesn't mention are reported only with `--strict`.

## A codec says which operators queries may offer for its type

A codec declares with *traits* which operators queries may offer for its values. There are five, and each brings certain operators:[^POS-68410]

[^POS-68410]: **POS-68410.** There must be exactly five traits that bring built-in operators: `equality`, `order`, `boolean`, `numeric` and `textual`. *Scope:* Every codec. A package can't add another trait that brings a built-in operator. An extension can give its codecs traits of its own, with its name in front, such as `cipherstash:equality`, which only its own functions use. *Explained in:* [Glossary](../../glossary.md#trait)

| Trait | What the values allow | Operators |
| --- | --- | --- |
| `equality` | comparing two of them for equality | `eq`, `neq` |
| `order` | ordering them | `gt`, `lt`, `gte`, `lte`, and sorting with `asc` and `desc` |
| `boolean` | using them as a condition | in `where` and `having`, and with `and`, `or` and `not` |
| `numeric` | calculating with them | arithmetic, and `sum` and `avg` where the target declares them for the type |
| `textual` | treating them as text | `like`, `ilike` and other functions for text |

A type whose codec lacks `equality` thus can't be filtered with `eq`, and can't be the type of an enum.[^POS-23116] A codec usually declares several traits: a number has `equality`, `order` and `numeric`. A codec without traits has only the functions that are registered for it.[^POS-39212] These don't depend on traits.

[^POS-23116]: **POS-23116.** A type whose codec lacks the trait `equality` must offer neither `eq` nor `neq`, and no enum can have it. *Scope:* Every codec.
[^POS-39212]: **POS-39212.** Queries must offer an operator that needs a trait only for a field whose codec declares this trait, and not by a list of types. *Scope:* The built-in operators of the ORM client and the query builder, on SQL databases and on MongoDB. Functions that are registered for a certain codec don't depend on traits. *Explained in:* [Glossary: Codec](../../glossary.md#codec), [Glossary: Trait](../../glossary.md#trait), [Types and values](../types-and-values.md#a-query-offers-only-the-operators-that-fit-a-fields-type)

A codec may declare a trait only if the database can do for the type what the trait says, because a trait is a promise.[^POS-71314] For example, a codec for PostgreSQL may only declare `textual` if PostgreSQL accepts the column wherever it expects text, also in a text search and in its index. An application can't add a trait to a codec from another package.[^POS-36218] It writes a codec of its own instead. The set of five is fixed, too ([ADR 202](../../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md), [ADR 203](../../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md)).

[^POS-71314]: **POS-71314.** A codec may declare a trait only if the database accepts the column wherever the operators of this trait need it. *Scope:* Every codec. On PostgreSQL, `textual` includes a text search and its index.
[^POS-36218]: **POS-36218.** An application must not be able to add a trait to a codec from another package: it writes a codec of its own instead. *Scope:* Every codec.

A trait isn't a *capability*.[^POS-37838] A capability depends on the version of the database or on the connection. What can be done with a number doesn't.

[^POS-37838]: **POS-37838.** A trait must not depend on the version of the database or on the connection. *Scope:* Every trait. What depends on these is a capability.

## A codec works with every driver, and writes no SQL

On SQL databases, a codec works with every driver of its own database. The following rules make this possible, and also that Prisma ORM can rely on every type in the same way ([ADR 155](../../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)):

- **It reads what the driver passes on,** and on SQL databases never expects that the driver's library has parsed it.[^POS-87037] On PostgreSQL, that is the text that the server prints, or bytes.
- **It leaves the SQL to the adapter.**[^POS-22232] On PostgreSQL, the *adapter*, which writes the SQL, decides by the data type whether a parameter needs a cast, such as `$1::vector`.[^POS-26275] The author of a type has nothing to set for this.[^POS-26275]
- **On SQL databases, it always gives the driver the same kind of value.**[^POS-28156] This is usually text, or bytes. It doesn't change between the two from value to value.
- **It refuses what its application value can't represent.**[^POS-51538] A codec that reads integers as a JavaScript `number` refuses one beyond 2^53 − 1, and a codec for a JavaScript `Date` refuses `infinity`. Digits below a millisecond are an exception: a codec for a JavaScript `Date` refuses them in a default, but drops them when it reads a row ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md), [ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-85659]
- **It gives the same value for a row and for the contract.**[^POS-57968] A default or a value of an enum in the contract is read as what a query would return for it.
- **On SQL databases, it says how its values are written into JSON,** because `include` can load rows as JSON.[^POS-80601] The value there must be one that the codec reads like that of an ordinary row. There is no default for this, because an omission would go unnoticed until it changes a value.[^POS-80601]
- **It says which JSON type it writes,** if it is for PostgreSQL.[^POS-84902] Without this, a field of a value object can't have its type, because the check of the value object needs to know it ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).

[^POS-87037]: **POS-87037.** A codec must never rely on what the driver's library makes of a value. *Scope:* Codecs for SQL databases, so that a driver can be exchanged. On PostgreSQL, a codec reads the text that the server prints, or bytes. On MongoDB, codecs read the BSON values that the driver gives. *Explained in:* [Glossary](../../glossary.md#codec), [Types and values: Types and values](../types-and-values.md#types-and-values), [Types and values: The codec converts values to the database's form and back](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-22232]: **POS-22232.** A codec must not write SQL text into a query: it only converts values, and the adapter writes the statement. *Scope:* Codecs for SQL databases. A codec describes as an expression, and not as text, how its values are written into JSON, and on MySQL and MariaDB also a cast that its parameter needs. The rule is about queries: the operations that a codec's function `onFieldEvent` returns for a migration may contain SQL.
[^POS-26275]: **POS-26275.** The adapter must decide by itself where a statement needs a cast, and the author of a type must have nothing to set for this. *Scope:* PostgreSQL. Its adapter casts a parameter unless its type is one that PostgreSQL recognizes reliably, and casts a list. The exception is a value for a raw column, also a list, which never gets a cast, because a cast could cut it. *Explained in:* [Adding a database](../databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan)
[^POS-28156]: **POS-28156.** A codec must always give the driver the same kind of value, and not change it from value to value. *Scope:* Codecs for SQL databases. It is usually text, or bytes, and for some types a number, a boolean or a `bigint`. `null` stays `null`. The codec of raw columns is an exception, because it passes each value on as it is.
[^POS-51538]: **POS-51538.** A codec must refuse a value that its application value can't represent. *Scope:* Every codec. One that reads integers as a JavaScript `number`, for example, refuses an integer beyond 2^53 − 1. There are two exceptions. A codec for a JavaScript `Date` refuses digits below a millisecond in a default, but drops them when it reads a row. And numbers inside a JSON document become a JavaScript `number`, which can round them.
[^POS-85659]: **POS-85659.** A codec for a JavaScript `Date` must drop digits below a millisecond when it reads a row. *Scope:* Columns that store more than three digits after the second. A default with such digits is refused. *Explained in:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text), [Choosing a type](choosing-a-type.md#datetime-is-for-a-moment-and-date-for-a-calendar-day)
[^POS-57968]: **POS-57968.** A codec must read a default or an enum's value in the contract as what a query would return for it. *Scope:* Every codec.
[^POS-80601]: **POS-80601.** A codec must say how the database writes its values into JSON, in a form that the codec reads like that of an ordinary row. *Scope:* Codecs for SQL databases, because `include` can load rows as JSON. There is no default for this, because an omission would go unnoticed until it changes a value. *Explained in:* [Types and values](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-84902]: **POS-84902.** A codec for PostgreSQL has to say which JSON type it writes, or a field of a value object can't have its type. *Scope:* PostgreSQL, because the check constraint of the value object needs to know it.

**PostgreSQL's dates reach the codec in one format.** PostgreSQL prints them in a style that can be set for each connection. Prisma ORM needs the ISO style, and the driver ensures it on every connection.[^POS-24468] If a value still arrives in another style, the codec refuses it.[^POS-32814] It would otherwise have to guess whether `03/04/2027` is in March or April. A codec never changes a setting of the connection itself. If one keeps it from reading a value, its error names this setting.

[^POS-24468]: **POS-24468.** PostgreSQL's driver must ensure on every connection that dates are printed in the ISO style. *Scope:* PostgreSQL, also on connections of a pool that the application has passed.
[^POS-32814]: **POS-32814.** A codec must never change a setting of the session, and if it can't read a value because of one, it must refuse the value and name the setting. *Scope:* Every codec. *Explained in:* [Adding a database](../databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm)

The data type checks whether a value or a parameter is valid for the type at all.[^POS-53637] `numeric(10,2)` refuses a third digit after the point in a default, and `vector(3)` a fourth number. If the application writes a decimal with too many digits, it isn't refused: the database rounds it. A codec checks only parameters that it has for itself.[^POS-53637] An example is the schema in the type that the extension for the library arktype brings. Such a parameter can be set only in a TypeScript contract, and not in a Prisma schema.[^POS-52360]

[^POS-53637]: **POS-53637.** The data type must check whether a value or a parameter is valid for the type, and a codec only the parameters that it has for itself. *Scope:* Every type, so `numeric(10,2)` refuses a third digit after the point in a default. A codec also refuses a value that its application value can't represent, or that its database can't store, such as `NaN` on SQLite. *Explained in:* [Types and values](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-52360]: **POS-52360.** A parameter that a codec has for itself can be set only in a TypeScript contract. *Scope:* Every such parameter, such as the schema in the type of the extension for arktype.

The TypeScript type can depend on the parameters: `Vector(1536)` is read as `Vector<1536>` ([ADR 186](../../../architecture%20docs/adrs/ADR%20186%20-%20Codec-dispatched%20type%20rendering.md)).[^POS-12493]

[^POS-12493]: **POS-12493.** The TypeScript type of a value may depend on the parameters of its type. *Scope:* Every codec, such as `Vector<1536>` for `Vector(1536)`.

A codec runs for each value of a result. The time that it takes has to stay within what the runtime may add to a query.[^POS-50895]

[^POS-50895]: **POS-50895.** The time that a codec takes for the values of a result has to stay within what the runtime may add to a query. *Scope:* Codecs that only calculate. One that waits for a service takes longer.

## A codec can be asynchronous

A codec can return a promise, and the application still gets the finished value.[^POS-62699] For an encrypted column, for example, it asks a service for the key. Only the two conversions for queries can wait.[^POS-37157] Reading a contract and creating a client never do ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)).

[^POS-62699]: **POS-62699.** A codec may wait for something, such as a key from a service, and the application must still get finished values in its rows. *Scope:* The two conversions for queries, on every database. *Explained in:* [Writing an extension](../extensions/writing-an-extension.md#the-same-input-always-gives-the-same-contract-migration-and-sql), [Types and values](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-37157]: **POS-37157.** Reading a contract and creating a client must never wait for a codec. *Scope:* Every codec: only the two conversions for queries can wait.

On SQL databases, a codec that only calculates can offer a direct way that needs no promise.[^POS-52550] Most codecs only calculate, and a promise for each value of a large result would cost time. If somebody builds on this codec and replaces only the way with a promise, Prisma ORM uses the replacement, and not the direct way of the original.[^POS-72792] Values in a list always go the way with a promise ([ADR 362](../../../architecture%20docs/adrs/ADR%20362%20-%20A%20SQL%20codec%20that%20never%20waits%20is%20used%20without%20a%20promise.md)).

[^POS-52550]: **POS-52550.** A codec that never waits may offer a direct way without a promise, which Prisma ORM then uses. *Scope:* Codecs for SQL databases. Values in a list always go the way with a promise.
[^POS-72792]: **POS-72792.** If somebody builds on a codec and replaces only its way with a promise, Prisma ORM must use the replacement, and not the direct way of the original. *Scope:* Codecs for SQL databases.

If the application cancels a query, the query fails at the next moment at which the runtime looks at the signal, for example while a codec waits.[^POS-49006] A statement that was already sent isn't cancelled in the database by this, unless it is a read whose rows the driver is still fetching while the application reads them.[^POS-64488] The codec gets the same signal, and should pass it on to the service that it calls.[^POS-49118] If it doesn't, its work goes on in the background, and nobody uses the result. On SQL databases, a codec also learns which column it reads.[^POS-10087] It doesn't learn this for a computed value, or for a value in rows that `include` has loaded ([ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)).

[^POS-49006]: **POS-49006.** If a query is aborted by its `AbortSignal`, it must fail for the application at the next moment at which the runtime looks at the signal. *Scope:* Every query to which a signal was given. On SQL databases, these moments are before any work, while the hook `beforeEncode` is working, while codecs convert values, and between two rows. On MongoDB, they are before any work, while `beforeEncode` is working, and while codecs convert the parameters. While the runtime waits for the database, it doesn't look, so an `execute` that was already sent still gives its result. *Explained in:* [Creating and closing a client](../runtime-and-middleware/client.md#an-application-can-abort-a-query-with-an-abortsignal)
[^POS-64488]: **POS-64488.** Aborting a query by its `AbortSignal` doesn't cancel a statement that was already sent to the database. *Scope:* Every query to which a signal was given, on every database. So a write that was aborted may still be stored, even if the application gets an error. The exception is a read whose rows the driver fetches while the application reads them, as with `cursor` on PostgreSQL or `stream` on MySQL and MariaDB: if it is aborted between two rows, the driver ends it, as when the application leaves the loop early. An `INSERT`, `UPDATE` or `DELETE` that returns rows still runs to its end. *Explained in:* [Creating and closing a client](../runtime-and-middleware/client.md#an-application-can-abort-a-query-with-an-abortsignal)
[^POS-49118]: **POS-49118.** A codec should pass on the signal with which the application can cancel a query to the service that it calls. *Scope:* Every codec that calls a service. Otherwise its work goes on in the background, and nobody uses the result.
[^POS-10087]: **POS-10087.** A codec must be told which column it reads. *Scope:* SQL databases, when a value is read and not when one is written. It isn't told for a computed value, or for a value in rows that `include` has loaded.

## A list of values uses the codec of its elements

The codec of the elements reads each element of a list as it reads a single value.[^POS-61025] PostgreSQL sends an array as one text, and the PostgreSQL target divides it. So a list of an enum is read in the same way as a list of texts. The contract has no lists inside lists ([ADR 251](../../../architecture%20docs/adrs/ADR%20251%20-%20Target-owned%20Postgres%20list%20framing.md)).[^POS-43935]

[^POS-61025]: **POS-61025.** The codec of the elements must read and write each value of a list, and the target must divide the text of the array. *Scope:* Lists on PostgreSQL, so an author of a type needs nothing of their own for lists.
[^POS-43935]: **POS-43935.** The contract must have no lists inside lists. *Scope:* Every contract.

## A codec can add operations to a migration

On PostgreSQL and SQLite, a codec can have a function that is called while a migration is planned, when a column with this codec is added, dropped or altered.[^POS-77863] An extension for encryption, for example, may have to register each column that can be searched. It can't do this in a migration of its own, because the columns belong to the application. The function isn't called if only the codec of a column changes.[^POS-77863] The function returns operations, which come after those that change the tables, in a fixed order.[^POS-93208] `migration plan` writes them into the application's migration, where the team reviews them.[^POS-49963] Each has an id, which the contract signature records, so that Prisma ORM can tell whether the work was done in a database.[^POS-41761] The function can't read the database ([ADR 213](../../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)).[^POS-36897]

[^POS-77863]: **POS-77863.** Prisma ORM must call a function of an extension while it plans a migration whenever a column of the extension's type is added, dropped or altered. *Scope:* PostgreSQL and SQLite, for codecs that have the function `onFieldEvent`, in the application's contract. It isn't called if only the codec of a column changes. *Explained in:* [Extensions](../extensions.md#your-own-migrations-add-an-extensions-types-and-indexes), [Writing an extension: Writing an extension](../extensions/writing-an-extension.md#writing-an-extension), [Writing an extension: An extension can bring an operation that any migration may contain](../extensions/writing-an-extension.md#an-extension-can-bring-an-operation-that-any-migration-may-contain)
[^POS-93208]: **POS-93208.** The operations that an extension returns for a column of its type must come after those that change the structure, so that a new column exists when they run. *Scope:* Codecs with the function `onFieldEvent`. The extension's own migrations have run before the application's.
[^POS-49963]: **POS-49963.** The operations that an extension returns for a column of its type must become part of the application's migration. *Scope:* Codecs with the function `onFieldEvent`. *Explained in:* [Extensions](../extensions.md#your-own-migrations-add-an-extensions-types-and-indexes)
[^POS-41761]: **POS-41761.** Each operation that an extension returns for a column of its type must have an id, which the contract signature records. *Scope:* Codecs with the function `onFieldEvent`, so that Prisma ORM can tell whether the work was done in a database.
[^POS-36897]: **POS-36897.** The function of an extension that Prisma ORM calls for each column of its type must not wait for anything, so it can't look into the database. *Scope:* The function `onFieldEvent` of a codec.

## An explicit type is named after its column type

An *explicit type* fixes how a value is stored and as what the application reads it. If a column type can be read in several ways, a suffix says in which. A *convenience type*, such as `DateTime`, stands for one of them. `timestamptz` can be read as a JavaScript `Date`, as `Temporal` or as text. So there are `TimestamptzJsDate`, `TimestamptzTemporal` and `TimestamptzString`. All of them have a suffix, because one without a suffix would look like the obvious choice.[^POS-66635] A column type that is read in only one way needs none, as with `Int4` or `Uuid`. If a database has no column type for something, the explicit type is named after what the text means, as with `DateString` on SQLite.[^POS-38722]

[^POS-66635]: **POS-66635.** If a data type can be read as several kinds of value, the names of all its explicit types must have a suffix that says which one. *Scope:* Every database, such as `TimestamptzJsDate` and `TimestamptzString`. What counts is the data type and not the column type: SQLite stores texts, dates and JSON documents in `text` columns, but as different data types, so `Text` needs no suffix. The recorded exception is `Decimal128` on MongoDB, which has none. *Explained in:* [Glossary](../../glossary.md#explicit-type)
[^POS-38722]: **POS-38722.** An explicit type must be named after the column type of its database, or, if the database has none for such a value, after what the stored value means. *Scope:* Every database, such as `Int4` on PostgreSQL and `DateString` on SQLite. If this would be the name of a convenience type, another name is used, first of all the second name that the database has for the type, such as `Int4` for `int` on MySQL. MySQL also uses its second name where this is PostgreSQL's name for the same column type, such as `Float8` for `double`, so that one column type has one name on all SQL databases. Exceptions are recorded, such as `PlainJson`, `BsonString` on MongoDB and `IntegerBoolean` on SQLite, and the types for `decimal` on MySQL, which are called `NumericBigNumber` and `NumericString` as on PostgreSQL. *Explained in:* [Glossary](../../glossary.md#explicit-type), [Types and values](../types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field)

An explicit type and a convenience type never have the same name.[^POS-56250] If the rule would lead to this, the explicit type gets the second name that the database has for the type, such as `Int4` on MySQL, or a suffix. Where neither gives a meaningful name, an exception is recorded: `PlainJson` on every database, `BsonString` on MongoDB and `IntegerBoolean` on SQLite. There are two more exceptions. On MongoDB, `Decimal128` gives text and has no suffix, although `Decimal128BigNumber` reads the same type. On MySQL, the types for `decimal` have the names that PostgreSQL's have, `NumericBigNumber` and `NumericString`, so that one column type has one name on all SQL databases.

[^POS-56250]: **POS-56250.** An explicit type and a convenience type must never have the same name. *Scope:* Every database. Where they would, the explicit type gets the first of these that is possible: the second name that the database has for the type, such as `Int4` on MySQL; a suffix for the value, if this gives a meaningful name, such as `DecimalString` on SQLite; or a recorded exception, which is `PlainJson` on every database, `BsonString` on MongoDB and `IntegerBoolean` on SQLite.

The rule for names is the same on all databases, but the names of explicit types can differ.[^POS-92786] A common name for types that differ would only hide the difference ([ADR 257](../../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).

[^POS-92786]: **POS-92786.** The names of explicit types may differ from database to database, but the rule by which they are named must be the same. *Scope:* Every database, because a common name for types that differ would only hide the difference.

## A type can be renamed, but a codec's id can't

Prisma ORM can give a type in the contract source a better name. The old one remains until the next major version, and is marked as deprecated.[^POS-62188] It gives the same contract. In a Prisma schema, `contract emit` warns and names the new one, and in TypeScript, the editor shows the old one as deprecated.

[^POS-62188]: **POS-62188.** If Prisma ORM renames a type in the source, the old name must remain until the next major version, marked as deprecated, and give the same contract. *Scope:* Every name of a type in a Prisma schema and in TypeScript, from release 8.0. For a Prisma schema, `contract emit` warns and names the new one. In TypeScript, the editor shows the old one as deprecated.

The id of a codec is never renamed. An id such as `pg/int8@1` stands in every contract, enters its hash, and so stands behind the signatures of databases and in migrations. A new id would change all of them without a change to any table. So it stays, even if it no longer matches the name of the type: `Int8BigInt` has the codec `pg/int8@1` ([ADR 257](../../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).[^POS-64041]

[^POS-64041]: **POS-64041.** Prisma ORM must not rename the id of a codec. *Scope:* Every codec, because its id stands in every contract and enters the hash, even if it no longer matches the name of the type. If one ever has to change, both ids must be accepted for one release line, and `contract emit` writes the new one.
