---
type: Subject Page
title: "Types and values"
description: "Which type a field can have, how the database stores a value, and as what the application reads it, for numbers, dates, enums, structured data and generated values. For example: a decimal is stored as a numeric column and read as a BigNumber, and a calendar date is read as text. The list of all types is in the reference \"Scalar types\". What a model or a value object is belongs to \"Data contract\"."
x-presents: [POS-69697, POS-40743]
x-belongs-to: /design/overview.md
---

# Types and values

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The type of a field, such as `Decimal` or `DateTime`, decides how the database stores a value, and as what the application reads and writes it. Prisma ORM converts between the two.[^POS-23866] PostgreSQL stores the total of an order as a `numeric`, for example, and the application gets a `BigNumber`, an object that has every digit of it.

[^POS-23866]: **POS-23866.** Codecs must convert the values between the application and the database, in both directions. *Applies to:* Every query on SQL databases, and on MongoDB the ORM client, the parameters of prepared statements, and those results of the query builder whose fields come unchanged from the contract. A computed field, and a row after a stage that reshapes it, such as `group`, reach the application as MongoDB's driver gives them, and so does the result of a raw command. Values that are written directly into MongoDB's query builder or a raw command are sent as they are, unless the author wraps them in a `MongoParamRef` with a codec. On SQL databases, a result column without a codec, such as some computed ones, reaches the application as the driver gives it, on PostgreSQL as the database's text. *Why:* [Databases](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)

A conversion is needed because a database and JavaScript don't have the same types. A JavaScript `number` can't represent every integer that fits into PostgreSQL's `bigint`, and not every JavaScript platform has a type for calendar dates. Often there is more than one sensible result: one application wants to calculate with the total, and another only prints it as text. If this were left to the *[driver](../glossary.md#driver)* and the library behind it, which connect to the database, the application would get whatever the library makes of a value.[^POS-87037] So the *[contract](../glossary.md#contract)*, the agreement between the application and its database, says two things about each field: how the database stores it, and as what the application reads it ([Data contract](data-contract.md)).[^POS-19432] Which types there are depends on the database, because they come from the package that supports it, or from an extension ([below](#column-types-come-from-targets-and-extensions-and-not-from-the-framework)).

[^POS-87037]: **POS-87037.** A codec must never rely on what the driver's library makes of a value. *Applies to:* Codecs for SQL databases, so that a driver can be exchanged. On PostgreSQL, a codec reads the text that the server prints, or bytes. On MongoDB, codecs read the BSON values that the driver gives. *Why:* [Adding a type](types-and-values/adding-a-type.md), [Adding a type: A codec doesn't rely on the driver's library, and leaves the SQL to the adapter](types-and-values/adding-a-type.md#on-sql-databases-a-codec-works-with-every-driver-of-its-database-and-leaves-the-sql-to-the-adapter)
[^POS-19432]: **POS-19432.** The contract must state for each field how it is stored and as what the application reads it. *Applies to:* Every field of a model, and on MongoDB every field of a document.

The team of a shop on PostgreSQL, for example, describes its orders with this model in a *Prisma schema*, from which Prisma ORM makes the contract:

```prisma
enum OrderStatus {
  open
  paid
  shipped
}

type Address {
  street  String
  city    String
  country String
}

model Order {
  id        Uuid        @id @onCreate(uuid(7))
  orderNo   BigInt      @unique
  total     Decimal(precision: 10, scale: 2) @default(0)
  placedAt  DateTime    @default(now()) @onCreate(now())
  deliverOn Date?
  status    OrderStatus @default(open)
  address   Address
}
```

The `total` of 19.90 goes from this model to the database and back in the sections below.

## A convenience type such as `DateTime` names the kind of value, and not the column type

The types that are usually written in a model, such as `Int`, `Decimal` and `DateTime`, are called *[convenience types](../glossary.md#convenience-type)*. Each says what kind of value a field has for the application, and not which column type the database uses for it.[^POS-55789] `Int` is an integer, `Decimal` a decimal number, `DateTime` a moment in time, and `Date` a calendar date. There are others, such as `BigInt`, `String`, `Boolean` and `Json`. The name alone is enough, but two arguments change what it stands for: `storage` chooses another column type, and `as` another kind of value in the application.[^POS-98766] The defaults work on every JavaScript platform, without anything to install.[^POS-79129] A combination that Prisma ORM doesn't offer is refused where it is written ([ADR 279](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md), [ADR 316](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).[^POS-68141]

[^POS-55789]: **POS-55789.** A convenience type, such as `DateTime`, must say what kind of value a field has for the application, and not which column type the database uses. *Applies to:* Every convenience type, in a Prisma schema and in TypeScript. The argument `storage` chooses another column type.
[^POS-98766]: **POS-98766.** A convenience type must be usable by its name alone, and take the argument `storage` for another column type, and `as` for another kind of value in the application if at least one database offers several. *Applies to:* Every convenience type. `storage` is there even if a database has only one column type for it. `Int`, `Float`, `String`, `Boolean`, `Bytes` and `Json` have no `as`. The two arguments are the same on every database, except that `Decimal` on SQLite has no `as`. Their values are each database's own. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#a-convenience-type-means-the-same-on-every-database-but-may-be-stored-and-handled-differently)
[^POS-79129]: **POS-79129.** What a convenience type stands for without arguments must work on every JavaScript platform, without anything to install. *Applies to:* Every convenience type, so none of them gives `Temporal` without being asked.
[^POS-68141]: **POS-68141.** Prisma ORM must refuse a combination of arguments of a convenience type that it doesn't offer, where it is written. *Applies to:* Every convenience type, such as `BigInt(storage: numeric, as: number)` on PostgreSQL.

With the argument `as`, the application gets another kind of value. To print the totals, the team can write `Decimal(as: string, precision: 10, scale: 2)`. The application then gets the text `"19.90"`, and the column is the same. With `DateTime`, however, `as` also changes how many digits after the second are stored by default. `DateTime` is a `timestamptz(3)` column, and `DateTime(as: string)` a `timestamptz` with six digits. If the column is to stay the same, the team adds `precision: 3`.

A convenience type means the same on every database: `DateTime` is a moment in time on each.[^POS-39599] How it is stored is decided by the *[target](../glossary.md#target)*, the package that supports one database, because no column type exists in all of them.[^POS-81167] SQLite, for example, has none for a point in time and stores text ([ADR 315](../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)).

[^POS-39599]: **POS-39599.** A convenience type must mean the same kind of value on every database. *Applies to:* Every convenience type. How it is stored, and what happens where the databases differ, can be different.
[^POS-81167]: **POS-81167.** The target must decide for which explicit type a convenience type stands. *Applies to:* Every convenience type on every database, because no column type exists in all of them.

If the models are written in TypeScript, the types are functions with the same names, as in `type.Decimal({ precision: 10, scale: 2 })`.[^POS-76362] More on this is on [Choosing a type](types-and-values/choosing-a-type.md).

[^POS-76362]: **POS-76362.** A type must have the same name in a Prisma schema and in TypeScript. *Applies to:* Every type of a target or an extension that can be written in both. In TypeScript, it is a function. A type whose codec has parameters of its own, such as the schema of arktype, can be written only in TypeScript. *Why:* [Adding a type](types-and-values/adding-a-type.md#an-extension-describes-a-type-once-for-all-parts-of-prisma-orm)

## The contract stores the data type of a field, and the codec that converts its values

A convenience type with its arguments stands for exactly one *[explicit type](../glossary.md#explicit-type)*, which leaves nothing open.[^POS-97023] It consists of a *data type* with its parameters, which says how the value is stored, and of a *[codec](../glossary.md#codec)*, which converts the value for the application.[^POS-88918] For the total, this means:

[^POS-97023]: **POS-97023.** A convenience type with its arguments must stand for exactly one explicit type, which leaves nothing open. *Applies to:* Every use of a convenience type on a given database.
[^POS-88918]: **POS-88918.** An explicit type must fix both the data type with its parameters, by which a value is stored, and the codec that converts it for the application. *Applies to:* Every explicit type.

- The team writes the convenience type `Decimal(precision: 10, scale: 2)`.
- It stands for the explicit type `NumericBigNumber(10, 2)`.
- This consists of the data type `pg/numeric`, which is PostgreSQL's `numeric`, with the parameters 10 and 2, and of a codec that gives a `BigNumber`.

The contract contains the data type, its parameters and the id of the codec, and neither of the two names.[^POS-75817] This is `total` in `contract.json`, without its default:

[^POS-75817]: **POS-75817.** The contract must contain for each column the data type, its parameters and the id of the codec, and neither the name of the convenience type nor that of the explicit type. *Applies to:* Every column of a SQL contract. A raw column has the name of the database's type.

```json
"total": {
  "codecId": "pg/numeric-bignumber@1",
  "dataType": "pg/numeric",
  "nullable": false,
  "typeParams": { "precision": 10, "scale": 2 }
}
```

So migrations, `db verify` and queries never have to deal with a convenience type ([ADR 279](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-75817] The team can also write an explicit type directly.[^POS-39405] It is named after what the database stores.[^POS-38722] If this can be read as several kinds of value, the name usually also says which one. In Prisma 7, `Int` was an integer of 32 bits on PostgreSQL and of 64 bits on SQLite, so whoever read a Prisma schema without knowing the database couldn't tell what was stored ([ADR 257](../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).

[^POS-39405]: **POS-39405.** A team may write an explicit type directly in place of a convenience type. *Applies to:* Every contract source for Prisma 8, in a Prisma schema and in TypeScript. The schema of an earlier Prisma version has only the types of that version.
[^POS-38722]: **POS-38722.** An explicit type must be named after the column type of its database, or, if the database has none for such a value, after what the stored value means. *Applies to:* Every database, such as `Int4` on PostgreSQL and `DateString` on SQLite. If this would be the name of a convenience type, another name is used, first of all the second name that the database has for the type, such as `Int4` for `int` on MySQL. MySQL also uses its second name where this is PostgreSQL's name for the same column type, such as `Float8` for `double`, so that one column type has one name on all SQL databases. Exceptions are recorded, such as `PlainJson`, and the types for `decimal` on MySQL, which are called `NumericBigNumber` and `NumericString` as on PostgreSQL. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#an-explicit-type-is-named-after-the-column-type-and-a-suffix-says-which-value-the-application-gets)

## A data type can have several codecs, each of which converts its values in its own way for the application

A data type is the type of a value that Prisma ORM stores or passes to the database.[^POS-76384] Most are types of the database itself, such as `pg/numeric`. A data type has a name in the database, parameters and values. It decides which values the contract can contain for a column, for example as a default, and in which form.[^POS-61227] A decimal stands there as text, so no digit is lost.

A *codec* converts these values for the application. When the application reads an order, the codec makes a `BigNumber` of the text `19.90` that comes from the database. When the application writes one, the codec makes text of the `BigNumber`. A codec can refuse a value that its data type allows, if the value for the application can't represent it. `BigInt(as: number)`, for example, refuses an integer that is too large for a `number`.

[^POS-61227]: **POS-61227.** The data type, and not the codec, must decide which values there are. *Applies to:* Every data type.
[^POS-76384]: **POS-76384.** A data type must own its name in the database, its parameters, its values and the form in which the contract stores a value. *Applies to:* Every data type. A type that is stored as another one has no name of its own in the database.

The data type and the codec are kept apart because a data type can have several codecs.[^POS-77408] For `pg/numeric`, one gives a `BigNumber`, another gives text. If each codec chose the form in the contract, the same written default would stand there differently, depending on the codec of its field, and every tool that compares contracts would need code for this. As it is, another codec by itself changes neither the stored default nor the column ([ADR 254](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-31793]

[^POS-77408]: **POS-77408.** A data type may have several codecs, which differ only in the value that the application gets. *Applies to:* Every data type, such as `pg/numeric` with one codec for a `BigNumber` and one for text.
[^POS-31793]: **POS-31793.** Another codec for the same data type must change neither the stored default nor the column. *Applies to:* Every column. If the choice of another value also changes a parameter, as with `DateTime(as: string)`, the column changes.

If the team switches `total` to `as: string`, only `codecId` changes in the contract. The `codecId` of a column stands in the section `storage`, whose hash tells one contract from another in migrations. So `migration plan` writes a migration that leads to the new contract, but it has no operations ([Data contract](data-contract.md#if-the-storage-hash-of-a-contract-stays-the-same-the-tables-of-the-database-can-stay-as-they-are), [ADR 322](../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).[^POS-36520]

[^POS-36520]: **POS-36520.** If only the codec of a column changes, `migration plan` must write a migration without operations, because the storage hash covers the codec. *Applies to:* Every column of a SQL contract.

## `contract emit` refuses a default that doesn't fit its column

The data type of the column decides whether it takes a default. It takes its own values, and those of other types for which it declares a *cast*, a conversion into its own values.[^POS-14782] The declaration belongs to the type that receives the value, because only the author of this type knows what the database takes.[^POS-14782] If there is no cast, or the value doesn't fit, `contract emit` refuses the default ([ADR 254](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-33953]

[^POS-43504]: **POS-43504.** Prisma ORM must first determine the data type of a written value, and then ask the type of the column whether it takes it. *Applies to:* Values that are written out in a Prisma schema. In TypeScript, the codec of the field converts the value. *Why:* [How a default is written and stored](types-and-values/values-in-the-contract.md#how-a-default-is-written-and-stored)
[^POS-70539]: **POS-70539.** Prisma ORM must not read the digits of a written number into a JavaScript `number` before it is checked. *Applies to:* Every number in a Prisma schema.

In a Prisma schema, the data type of a default follows from the way in which it is written: `0`, as in `@default(0)`, is a small integer, and `19.90` a decimal number.[^POS-43504] Prisma ORM doesn't read the digits into a JavaScript `number`, which would turn `100000000000000099` into `100000000000000100` before anything could check it.[^POS-70539]

[^POS-14782]: **POS-14782.** Only the type that receives a value may declare a cast, a conversion of another type's values into its own, and without a cast, it takes only its own values. *Applies to:* Every data type, also those of extensions. A cast is applied to values that are written in a contract source, and not to those of queries. *Why:* [How a default is written and stored](types-and-values/values-in-the-contract.md#a-column-takes-a-default-of-another-type-only-if-the-columns-type-declares-a-cast)
[^POS-33953]: **POS-33953.** `contract emit` must refuse a written default if it is neither a value of the column's type nor of a type for which this type has a cast, or if the value doesn't fit. *Applies to:* Every default that is written as a value: it is refused, and not rounded, such as `@default(0.005)` on a column with two digits. The exception is a floating-point column such as `Float`, which takes the nearest number that it can hold, and refuses only one that is out of its range. An expression with the tag `sql` isn't compared with the type of the column, but its text has to pass the checks for defaults. *Why:* [How a default is written and stored](types-and-values/values-in-the-contract.md#a-column-takes-a-default-of-another-type-only-if-the-columns-type-declares-a-cast)

For `total`, `@default(0)` is accepted, because `numeric` has a cast from integers. The contract stores `"0.00"`, with the two digits after the point that the column has. `@default(0.005)` is refused, because it has three.

On PostgreSQL, a date, a JSON document or bytes are written with a *tag* that says what the text is, as in `` date`2027-03-14` ``.[^POS-79581] An expression that the database computes has the tag `sql`, except for its functions `now()` and `autoincrement()`.[^POS-65597] In a TypeScript contract, every other default is a value of TypeScript.[^POS-90708] The codec converts it, the data type gives it its form, and the same default gives the same contract.[^POS-90708] More on this is on [How a default is written and stored](types-and-values/values-in-the-contract.md).

[^POS-79581]: **POS-79581.** A date, a time, a duration, a JSON document or bytes must be written in a Prisma schema with a tag that names the type of the text, and not as text in quotes. *Applies to:* Every such value in a schema for Prisma 8, with one exception: on MongoDB, a calendar date (`Date`) is written as text in quotes, because the tag `date` there means a moment. Types whose values are text, such as `varchar` and `uuid`, take text in quotes. In the schema of an earlier Prisma version, such defaults are in quotes, and Prisma ORM reads them as that version meant them. *Why:* [How a default is written and stored](types-and-values/values-in-the-contract.md#in-a-prisma-schema-the-type-of-a-default-follows-from-how-it-is-written)
[^POS-65597]: **POS-65597.** A default that the database computes must be written with the tag `sql`, except for `now()` and `autoincrement()`. *Applies to:* Every contract source for Prisma 8 on a SQL database, in a Prisma schema and in TypeScript. A Prisma 7 schema keeps its own form, `dbgenerated("…")`.
[^POS-90708]: **POS-90708.** In a TypeScript contract, a default must be a value of TypeScript, which the codec of the field converts and the data type then checks, and it must give the same contract as in a Prisma schema. *Applies to:* Every default that is a value. What the database computes is written as `.default(now())`, `.default(autoincrement())` or with the tag `sql`. *Why:* [How a default is written and stored](types-and-values/values-in-the-contract.md#the-data-type-decides-in-which-form-the-contract-stores-a-default)

## The codec converts each value on its way to the database and back

A written value goes from the application through the codec to the database, as when the shop stores an order:

```ts
import { BigNumber } from '@prisma/orm-postgres/runtime';

const order = await db.orm.public.Order.create({
  orderNo: 1001n,
  total: new BigNumber('19.90'),
  deliverOn: '2027-03-14',
  address: { street: 'Main St 1', city: 'Oslo', country: 'NO' },
});
```

Three parts divide the work. The *[adapter](../glossary.md#adapter)* writes the SQL, with a placeholder instead of the total.[^POS-45191] The codec converts the total.[^POS-23866] And the *[driver](../glossary.md#driver)* gets both separately and sends them to the database. The adapter never looks at a value, so the SQL is the same for every total ([ADR 155](../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)).[^POS-15498] The total goes through these forms:

[^POS-45191]: **POS-45191.** The adapter must write no value of a query into the statement, but a placeholder, and the values must reach the driver separately. *Applies to:* Values from the application, on SQL databases. How the driver gets them to the database is its own affair. *Why:* [Databases](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement)
[^POS-15498]: **POS-15498.** The adapter must decide from the types of the values in a query what to write, and never from the values themselves. *Applies to:* Every adapter for a SQL database. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)

| Where | The total |
| --- | --- |
| In the application | `new BigNumber('19.90')` |
| From the codec to the driver | the text `19.9`, because a `BigNumber` keeps no trailing zeros |
| In the column | `19.90` |
| From the driver to the codec | the text `19.90`, as PostgreSQL prints it |
| In `order.total` | a `BigNumber` that is equal to 19.9 |

Whether a value in a query fits its column, for example in its digits after the point, is checked by the database. The data type checks only what is written in the contract, such as a default.[^POS-53637] The codec refuses only what its value for the application can't represent, and what its database can't store, such as `NaN` on SQLite. If the shop writes a total of 19.999, for example, no part of Prisma ORM refuses it, and PostgreSQL rounds it to 20.00.

[^POS-53637]: **POS-53637.** The data type must check whether a value or a parameter is valid for the type, and a codec only the parameters that it has for itself. *Applies to:* Every type, so `numeric(10,2)` refuses a third digit after the point in a default. A codec also refuses a value that its application value can't represent, or that its database can't store, such as `NaN` on SQLite.

On SQL databases, a codec doesn't rely on what the driver's library makes of a value.[^POS-87037] Such libraries differ: one returns a timestamp as a JavaScript `Date`, another as text. If codecs had to deal with this, nobody could exchange a driver without checking every codec. So the driver for PostgreSQL passes on each value as the text that the server prints, or as bytes.[^POS-43487] The same codec also reads the rows that `include` loads. If the database returns these as JSON, it writes each value there in a form that the codec asks for and reads exactly.[^POS-80601] So a field has the same value in both.[^POS-23205]

[^POS-43487]: **POS-43487.** PostgreSQL's driver must pass on each value as the text that the server prints, or as bytes. *Applies to:* Every value in the result of an application's query on PostgreSQL. Bytes come only from columns of the type `bytea`. The driver with which the commands read the database's catalog is an exception.
[^POS-80601]: **POS-80601.** A codec must say how the database writes its values into JSON, in a form that the codec reads like that of an ordinary row. *Applies to:* Codecs for SQL databases, because `include` can load rows as JSON. There is no default for this, because an omission would go unnoticed until it changes a value. *Why:* [Adding a type](types-and-values/adding-a-type.md#on-sql-databases-a-codec-works-with-every-driver-of-its-database-and-leaves-the-sql-to-the-adapter)
[^POS-23205]: **POS-23205.** A field must have the same value in the application whether its row was read directly or loaded by `include`. *Applies to:* SQL databases.

A query notes the codecs of its parameters and results while it is built.[^POS-13202] A value for which none is known, such as some computed ones, arrives as the text of the server.[^POS-23866] If a stored value can't be read, the query fails, and the error names the column from which it comes.[^POS-62855] A codec can also wait for something, such as a key with which it decrypts a value.[^POS-62699] The application still gets finished values in its rows ([ADR 212](../../architecture%20docs/adrs/ADR%20212%20-%20AST-bound%20codec%20resolution.md), [ADR 204](../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)).[^POS-62699]

[^POS-13202]: **POS-13202.** A query must state the codecs of its parameters and results when it is built, and nothing may work them out later from names of tables and columns. *Applies to:* Queries on SQL databases. In raw SQL, the author names the codec of a computed column, and the adapter chooses one for a parameter without one.
[^POS-62855]: **POS-62855.** If a stored value can't be read, the query must fail, with an error that names the column from which it comes. *Applies to:* Every codec, for an ordinary row and for rows that `include` has loaded. On MongoDB, the error names the collection and the path of the field. A computed value has no column to name.
[^POS-62699]: **POS-62699.** A codec may wait for something, such as a key from a service, and the application must still get finished values in its rows. *Applies to:* The two conversions for queries, on every database. *Why:* [Adding a type](types-and-values/adding-a-type.md#a-codec-can-be-asynchronous-for-example-to-fetch-an-encryption-key)

## Prisma ORM reads a `BigInt` or a `Decimal` exactly, but the database can round a written value

A `BigInt` field, such as `orderNo`, is read as a JavaScript `bigint`.[^POS-90240] A JavaScript `number` wouldn't do, because it is exact for integers only up to 2^53 − 1. Beyond that, it is rounded without an error. A `Decimal` field is read as a `BigNumber` from the library `bignumber.js`, which adds, subtracts and multiplies exactly. Prisma ORM fixes the version of this library exactly, because the class is part of the types of the application.[^POS-32791] On SQLite, a `Decimal` is read as text ([ADR 316](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md), [ADR 322](../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).[^POS-69697]

[^POS-32791]: **POS-32791.** The version of `bignumber.js` must be fixed exactly. *Applies to:* Every package of Prisma ORM that uses it, because the class is part of the application's types.
[^POS-90240]: **POS-90240.** A field of the type `BigInt` must be read as a JavaScript `bigint`. *Applies to:* Every database, unless the team writes `as: number`.
[^POS-69697]: **POS-69697.** A field of the type `Decimal` must be read as a `BigNumber`. *Applies to:* Every database except SQLite, where it is text, unless the team writes `as: string`. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#a-convenience-type-means-the-same-on-every-database-but-may-be-stored-and-handled-differently)

With `BigInt(as: number)`, the application gets a `number` instead. The team can write this if the numbers stay small enough, for example because `JSON.stringify` refuses a `bigint`. A value that is too large for a `number` is then an error, both when it is read and when it is written.[^POS-36737]

[^POS-36737]: **POS-36737.** With `BigInt(as: number)`, a value that is too large for a `number` to hold exactly must be an error, when it is read and when it is written. *Applies to:* Every database that offers this choice.

On SQL databases, `count`, and `sum` over fields such as `Int` and `BigInt`, return a `number`, and fail rather than round it.[^POS-11326][^POS-73842] `countBigInt` and `sumBigInt` return a `bigint`.[^POS-18820] The `sum` of a decimal field stays in the type of the field, so for all totals it is a `BigNumber` ([ADR 347](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate's%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-30651]

[^POS-11326]: **POS-11326.** `count`, and `sum` over integers of a fixed size, must return a `number`. *Applies to:* The query builder and the ORM client on SQL databases. A sum over a column for integers of any size is a `bigint`, and a sum over no rows is `null`. *Why:* [Queries](queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return)
[^POS-73842]: **POS-73842.** If a total is too large for a `number` to hold exactly, the query must fail with an error, and never round it. *Applies to:* `count`, and `sum` over integers of a fixed size, in the query builder and the ORM client on SQL databases. `countBigInt` and `sumBigInt` return such totals exactly, or fail if the total is too large for the database's own type. *Why:* [Queries](queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs)
[^POS-18820]: **POS-18820.** `countBigInt` and `sumBigInt` must return an exact `bigint` or fail, `avgDecimal` must return the database's decimal mean without converting it to a `number`, and the author must choose them for each call. *Applies to:* Aggregates on SQL databases. `avgDecimal` exists only where the database has a decimal result for it, such as PostgreSQL. A mean such as 1/3 is as exact as the database computes it. There is no choice for all calls at once. *Why:* [Queries](queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return)
[^POS-30651]: **POS-30651.** The `sum` of a decimal field must have the type of the field. *Applies to:* SQL databases that have a column type for decimals, such as PostgreSQL and MySQL. Over no rows, it is `null`.

So nothing is rounded without an error when such a field is read, and on SQL databases when integers are counted or added.[^POS-21531] At other moments, digits can be lost:

[^POS-21531]: **POS-21531.** Reading a `BigInt` or a `Decimal` field, and counting and adding integers, must give all digits or report an error, and never round. *Applies to:* Reading on every database, and counting and adding in the query builder and the ORM client on SQL databases. Elsewhere, digits can be lost: `avg` of integers is a rounded `number`, a `Float` has limited precision, and numbers inside a JSON document become a JavaScript `number`.

- **When a decimal is written,** PostgreSQL, MySQL and MariaDB round it if the column has fewer digits after the point.[^POS-27410] A total of 19.999 becomes 20.00, because the column is a `numeric(10,2)`. SQLite stores a `Decimal` as text, with all its digits. In a default, a digit too many is refused, except for a `Float`, which takes the nearest number that it can hold.
- **When a `DateTime` is read as a JavaScript `Date`,** digits below a millisecond are dropped ([below](#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)).
- **When a JSON document is read, or `avg` is computed over integers,** the numbers become JavaScript's `number`, and can be rounded.[^POS-63630] `avgDecimal` returns the decimal number that the database has computed, as text.
- **A `Float` field** has limited precision in the database already.

[^POS-27410]: **POS-27410.** If the application writes a decimal with more digits after the point than the column has, the database rounds it, and Prisma ORM doesn't refuse it. *Applies to:* PostgreSQL, MySQL and MariaDB. On MySQL and MariaDB, the codec refuses a value with more than 30 digits after the point, or fewer if the column has more than 35 digits before it. A default with too many digits is refused on all of them. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#the-application-imports-bignumber-from-its-facade)
[^POS-63630]: **POS-63630.** `avg` over integers must return a `number`, which can be rounded, and `avgDecimal` the decimal number that the database has computed, as text. *Applies to:* `avg` on every SQL database. `avgDecimal` only on those that have it, such as PostgreSQL, where it also takes decimal fields.

## `DateTime` is read as a JavaScript `Date`, and calendar dates as text

The convenience type `DateTime` gives a JavaScript `Date`.[^POS-69131] This is a moment in time, which is right for `placedAt`. It is wrong for a calendar date such as `deliverOn`. Midnight on 14 March in Berlin is still 13 March in UTC, so the day before could be stored. For a calendar date, a time of day or a duration, JavaScript has types only on some platforms. So Prisma ORM's types `Date`, `Time` and `Duration` give text in ISO 8601, such as `"2027-03-14"`.[^POS-40743] Reading a calendar date or a time of day as a JavaScript `Date` isn't offered ([ADR 279](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-45872]

[^POS-69131]: **POS-69131.** A field of the type `DateTime` must be read as a JavaScript `Date`. *Applies to:* Every database, unless the team writes `as: temporal` or `as: string`. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#a-convenience-type-means-the-same-on-every-database-but-may-be-stored-and-handled-differently)
[^POS-40743]: **POS-40743.** Fields of the types `Date`, `Time` and `Duration` must be read as text in ISO 8601. *Applies to:* Every database, unless the team chooses another value with `as`. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#a-convenience-type-means-the-same-on-every-database-but-may-be-stored-and-handled-differently)
[^POS-45872]: **POS-45872.** Prisma ORM must not offer to read a calendar date or a time of day as a JavaScript `Date`. *Applies to:* The types `Date` and `Time` on every database, because the time zone could change the day.

The column of a `DateTime` stores three digits after the second by default, because a JavaScript `Date` has milliseconds.[^POS-83581] If a column stores more, the others are dropped when it is read.[^POS-85659] The team keeps them with `as: string` or `as: temporal`, whose columns store six digits by default. The second gives values of `Temporal`, newer JavaScript types for dates and times, and also works for `Date` and `Time`. An application that wants them where `Temporal` is missing has to load it.[^POS-21259] Prisma ORM never sets a global `Temporal`, and accepts values from any implementation of it.[^POS-41908] As text, a `timestamptz` is given in UTC, whatever time zone the connection to the database has set.[^POS-29025]

[^POS-83581]: **POS-83581.** A `DateTime` column must by default store three digits after the second if the field is read as a JavaScript `Date`, and six if it is read as text or `Temporal`. *Applies to:* PostgreSQL, MySQL and MariaDB, unless the team writes `precision`. SQLite and MongoDB always store three.
[^POS-85659]: **POS-85659.** A codec for a JavaScript `Date` must drop digits below a millisecond when it reads a row. *Applies to:* Columns that store more than three digits after the second. A default with such digits is refused. *Why:* [Adding a type](types-and-values/adding-a-type.md#on-sql-databases-a-codec-works-with-every-driver-of-its-database-and-leaves-the-sql-to-the-adapter)
[^POS-21259]: **POS-21259.** If a value is to be read or generated as `Temporal` and neither a global `Temporal` nor the substitute of the commands is there, this must fail with an error that says so. *Applies to:* Applications on a platform without `Temporal`, which have to load a polyfill. A process that also loads code of the commands, such as a development server, has their substitute and doesn't fail. To write a value that the application gives, none is needed. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#an-application-that-uses-temporal-may-need-a-polyfill)
[^POS-41908]: **POS-41908.** Prisma ORM must never set a global `Temporal`, and must accept values from any implementation of it. *Applies to:* Every client and every command. The code of the commands brings a substitute, which only Prisma ORM uses, and only in the process that has loaded this code. *Why:* [Choosing a type](types-and-values/choosing-a-type.md#an-application-that-uses-temporal-may-need-a-polyfill)
[^POS-29025]: **POS-29025.** A `timestamptz` that is read as text by a codec for this type must be given in UTC, whatever time zone the connection has set. *Applies to:* PostgreSQL, such as a field with `DateTime(as: string)`. A result column without a codec, and a raw column, have the text that the server prints, in the time zone of the connection.

## On PostgreSQL, a check constraint enforces an enum

In a table that Prisma ORM manages, PostgreSQL refuses a value that isn't in the enum, by a *check constraint*, a condition that it checks at each write.[^POS-41467] The status of an order is `open`, `paid` or `shipped`, stored as text. Prisma ORM gives the table this constraint, because TypeScript shows the application only these three values, and the database should then contain no others. The contract contains the values and also the check. Otherwise, the same contract could mean different schemas, depending on what Prisma ORM chooses when it creates the table ([ADR 157](../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md)).[^POS-26477] Which tables get no check, and why PostgreSQL's own enum types aren't used, is on [Enums, lists and structured data](types-and-values/enums-and-structured-data.md#enums-are-enforced-by-a-check-on-postgresql-a-column-type-on-mysql-and-a-validator-on-mongodb).

[^POS-41467]: **POS-41467.** On PostgreSQL, a check constraint must enforce an enum. *Applies to:* Enums that are written with `enum` in a contract source for Prisma 8, in the tables that Prisma ORM manages in full. A native enum type enforces its values itself, and an `enum` in a Prisma 7 schema is one. *Why:* [Enums and structured data](types-and-values/enums-and-structured-data.md#enums-are-enforced-by-a-check-on-postgresql-a-column-type-on-mysql-and-a-validator-on-mongodb)
[^POS-26477]: **POS-26477.** The contract must contain the check constraint of an enum, and not only its values. *Applies to:* PostgreSQL, for tables that Prisma ORM manages in full, because the same contract could otherwise mean different schemas. For other tables, it contains no such check.

For the application, `order.status` has the type `'open' | 'paid' | 'shipped'`. `db.enums.public.OrderStatus.values` has the list at run time.[^POS-92972] MongoDB enforces an enum in [another way](types-and-values/enums-and-structured-data.md), and so do MySQL and MariaDB if its values are text. On SQLite, and for an enum of integers on MySQL and MariaDB, nothing enforces it.[^POS-17520] If a column contains a value that isn't in the enum, a query returns it as it is, although the TypeScript type doesn't show it, because the client doesn't compare what it reads with the enum ([ADR 157](../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md)).

[^POS-92972]: **POS-92972.** `db.enums` must have the values of each enum at run time, in their order, as a query returns them, and say whether a value belongs to the enum and which name it has. *Applies to:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project, for example `1n` for a `BigInt`. Native enum types of PostgreSQL are in `db.nativeEnums`, also those that a Prisma 7 schema writes with `enum`. *Why:* [Enums and structured data](types-and-values/enums-and-structured-data.md#in-the-contract-the-names-of-an-enum-are-only-in-domain-the-section-for-the-application)
[^POS-17520]: **POS-17520.** The contract must state what enforces an enum, if something does. *Applies to:* Every enum. On PostgreSQL, this is a native enum type, or a check constraint in the tables that Prisma ORM manages in full. On MySQL and MariaDB, it is a column of the type `enum(…)`, which an enum with text as its values gets, and which the database enforces only in strict SQL mode, its default. On MongoDB, it is the validator, in the collections that Prisma ORM manages, but not with the schema of a Prisma 6 project. In all other cases, nothing in the database enforces the enum, for example on SQLite and for an enum of integers on MySQL and MariaDB. *Why:* [Data contract](data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it)

## Structured data is a value object if the team knows its fields, and otherwise JSON

A *[value object](../glossary.md#value-object)* is data of several fields that the team describes once, as here the `address` of an order, with `Address`.[^POS-15028] Each of its fields has a type of its own, as in a model, and TypeScript knows them. On PostgreSQL, the address is stored in a `jsonb` column.[^POS-60882] If Prisma ORM manages the table, a check constraint ensures that all required fields are there and no unknown ones.[^POS-43202] When something is a value object, and when a model, is explained on [Data contract](data-contract.md#the-contract-lists-the-models-separately-from-the-tables-and-columns-in-which-they-are-stored).

[^POS-15028]: **POS-15028.** A value object must be described once, with a type for each of its fields, so that TypeScript knows them. *Applies to:* Data with known fields, on every database. Data whose fields aren't known is JSON.
[^POS-60882]: **POS-60882.** A value object must be a `jsonb` column on PostgreSQL. *Applies to:* Every value object on PostgreSQL. On MongoDB, it is a document inside the document of its owner. *Why:* [Enums and structured data](types-and-values/enums-and-structured-data.md#on-postgresql-a-value-object-is-a-jsonb-column-with-a-check-constraint)
[^POS-43202]: **POS-43202.** On PostgreSQL, a check constraint must ensure that a value object has all its required fields, no field that it doesn't declare, and only values of the right JSON type. *Applies to:* Tables that Prisma ORM manages. A field that can be `null` may be missing or be `null`. Below the point where a value object contains itself, any object is accepted. *Why:* [Enums and structured data](types-and-values/enums-and-structured-data.md#on-postgresql-a-value-object-is-a-jsonb-column-with-a-check-constraint)

For data whose fields the team doesn't know, there is JSON. If the shop later stores the answer of its payment provider, for example, it uses `payment Json(storage: jsonb)?`, and gets a JSON value without further types. PostgreSQL has two column types for JSON. It can compare and index only `jsonb`, which would suit most applications better. `Json` alone still means `json`, because this is the exact name of that type, and because existing models with `Json` would otherwise get another column ([ADR 316](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).[^POS-20206]

[^POS-20206]: **POS-20206.** `Json` without arguments must stand for a `json` column on PostgreSQL, and `Json(storage: jsonb)` for a `jsonb` column. *Applies to:* PostgreSQL, in a contract source for Prisma 8. In a Prisma 7 schema, `Json` is a `jsonb` column, so it becomes `Json(storage: jsonb)` when the team moves to a Prisma 8 schema, but `Json @db.Json` is a `json` column and becomes `Json`. A `jsonb` column would suit most applications better, because it can be compared and indexed. *Why:* [Choosing a type](types-and-values/choosing-a-type.md), [Choosing a type: On PostgreSQL, `Json` is a `json` column, and `Json(storage: jsonb)` can be indexed](types-and-values/choosing-a-type.md#on-postgresql-json-is-a-json-column-and-jsonstorage-jsonb-can-be-indexed)

## `@default` lets the database supply a missing value, and `@onCreate` the client

`@default` lets the database supply the value if a query creates an order without a certain field, as for `status`.[^POS-74365] With `@onCreate`, the *client*, the part of Prisma ORM that runs inside the application, generates it before it sends the row.[^POS-53906] `@onUpdate` does the same for an update that sets at least one field. Two kinds of attribute are used so that whoever reads the model sees who writes the value ([ADR 275](../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-30401]

[^POS-74365]: **POS-74365.** A fixed default and a default from a function of the database must stand in `storage`, and the database must apply them. *Applies to:* Every default on a SQL database, such as `@default("open")` and `@default(now())`. *Why:* [Data contract](data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it)
[^POS-53906]: **POS-53906.** With `@onCreate`, the client must generate a missing value before it sends the row, and with `@onUpdate`, it must do the same for an update that sets at least one field. *Applies to:* Writes of the ORM client on every database, and of the query builder on SQL databases. The query builder on MongoDB, raw SQL and raw commands get no generated values.
[^POS-30401]: **POS-30401.** `@default` must never name a function that the client runs: a generated value is written with `@onCreate` or `@onUpdate`. *Applies to:* Every contract source for Prisma 8. `@default(now())` is the function of the database, and `@default(uuid())` is refused with a message that names `@onCreate(uuid())`. *Why:* [Generated values](types-and-values/generated-values.md#oncreate-and-onupdate-name-the-function-that-generates-a-value)

If the caller, the client and the database could each supply the value, this order applies ([ADR 158](../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md)):

1. The value that the caller has given, also `null` if the field allows it.[^POS-41214]
2. The value that the client generates.
3. The default of the database.
4. If there is none of these, and the column can't be `NULL`, the write is refused.[^POS-34711]

[^POS-41214]: **POS-41214.** A value that the caller gives must win over one that the client generates, and this over the default of the database. *Applies to:* Every field in a write, also if the given value is `null`.
[^POS-34711]: **POS-34711.** If a field without any value has a column that can't be `NULL`, the write must be refused. *Applies to:* Every write, if neither the caller nor the client nor a default of the database supplies a value.

`placedAt` has both attributes: the client writes the time for an order that is created through Prisma ORM, and the database for all others.[^POS-97673]

[^POS-97673]: **POS-97673.** A field may have `@default` and `@onCreate` together, and Prisma ORM must not warn about it. *Applies to:* SQL databases. The client's value serves writes of the ORM client and the query builder, and the default all others, also raw SQL. *Why:* [Generated values](types-and-values/generated-values.md#oncreate-and-onupdate-name-the-function-that-generates-a-value)

The contract contains no code for this.[^POS-84006] It names a *generator*, the part of the client that makes the value: the function `uuid(7)` in the model becomes the generator `uuidv7`.[^POS-22880] This stands in the section `execution`. Migrations tell contracts apart by the hash of `storage`. So another generator needs no migration, unlike another codec.[^POS-69525] More on this is on [Generated values](types-and-values/generated-values.md).

[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Applies to:* Every contract. *Why:* [Data contract](data-contract.md#tools-read-contractjson-and-never-run-the-contract-source), [From a source to the files](data-contract/emitting.md#a-typescript-source-has-to-be-deterministic-and-build-plain-data), [Migrations](migrations.md#a-contract-describes-the-schema-that-the-application-needs), [Generated values](types-and-values/generated-values.md#the-contract-names-the-generator-and-the-client-refuses-to-start-without-it)
[^POS-22880]: **POS-22880.** A default that the client makes must stand in the section `execution`, with the field and the name of the generator. *Applies to:* Every such value. For example, `@onCreate(uuid(7))` becomes the generator `uuidv7`. *Why:* [Data contract](data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it), [Generated values](types-and-values/generated-values.md#the-contract-names-the-generator-and-the-client-refuses-to-start-without-it)
[^POS-69525]: **POS-69525.** A changed generator must need neither a migration nor a new signature. *Applies to:* Every generated value, because it stands in the section `execution`, which has a hash of its own. Existing records keep their values. *Why:* [Generated values](types-and-values/generated-values.md#the-contract-names-the-generator-and-the-client-refuses-to-start-without-it)

## A query offers only what fits the type of a field, so some fields have no "greater than"

A codec declares what queries can do with its values: compare them for equality, order them, calculate with them, treat them as text, or use them as a condition. These are its *traits*. If an operator needs a trait, a query offers it only for a field whose codec has this trait.[^POS-39212] Orders can be sorted by `total`, for example. For `payment`, there is no "greater than": TypeScript reports it, and the method doesn't exist at run time either.[^POS-55133] This needs no list of types, so it also works for a type that an extension adds ([ADR 202](../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md)).[^POS-39212]

The codec of a field with a single value also determines its TypeScript type.[^POS-58788] An enum usually narrows it to its values, and a value object has the types of its fields. This never depends on the packages that are loaded when the application starts.[^POS-58788] So an editor and CI show the same type, without running anything ([ADR 131](../../architecture%20docs/adrs/ADR%20131%20-%20Codec%20typing%20separation.md)).

[^POS-58788]: **POS-58788.** The TypeScript type of a field must follow from its codec, and never from the packages that are loaded when the application starts. *Applies to:* Every field with a single value. An enum usually narrows the type to its values, and a value object has the types of its fields.

[^POS-39212]: **POS-39212.** Queries must offer an operator that needs a trait only for a field whose codec declares this trait, and not by a list of types. *Applies to:* The built-in operators of the ORM client and the query builder, on SQL databases and on MongoDB. Functions that are registered for a certain codec don't depend on traits. *Why:* [Writing an extension](extensions/writing-an-extension.md#adding-a-type-takes-a-data-type-codecs-and-a-name-such-as-pgvectorvector), [Adding a type](types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)
[^POS-55133]: **POS-55133.** An operator that a field's codec doesn't allow must be a type error, and must not exist at run time either. *Applies to:* The ORM client and the query builder, on SQL databases and on MongoDB, for operators that need a trait.

## Column types come from targets and extensions, and not from the framework

Column types come from the *targets*, each of which supports one database, and from *[extensions](../glossary.md#extension)*, packages that add something to Prisma ORM. The PostgreSQL target describes the data type `pg/numeric` and contains its codecs.[^POS-32364] An extension brings types in the same way, such as `pgvector.Vector(1536)` ([Adding a type](types-and-values/adding-a-type.md), [Extensions](extensions.md)). Types that all SQL databases share, such as `Raw`, come from the SQL family.[^POS-32364] The *framework*, the part of Prisma ORM that serves every database, has no type of any of them.[^POS-78413] It defines in which form a target or an extension describes a type, and the rules by which their types are combined. If two of them bring a type with the same name, this is an error, and none replaces the other.[^POS-58262] Only types that belong to a target, or to a whole *[family](../glossary.md#family)* of databases such as SQL, have names without a prefix.[^POS-98244] So what a name means never depends on the order in which packages are loaded ([ADR 170](../../architecture%20docs/adrs/ADR%20170%20-%20Pack-provided%20type%20constructors%20and%20field%20presets.md)).[^POS-58262]

[^POS-32364]: **POS-32364.** The types of a database's columns, with their data types and codecs, must be brought by its target, and types that only some applications need by an extension. *Applies to:* Every type. What is the same on all SQL databases, such as `Raw` and `sql.Varchar(n)`, comes from the SQL family. The core brings none.
[^POS-78413]: **POS-78413.** The core must have no type of any database: it defines only in which form a target or an extension describes a type, and by which rules their types are combined. *Applies to:* All code of the framework.
[^POS-58262]: **POS-58262.** If two packages bring a type with the same name, this must be an error, and none may replace the other. *Applies to:* Every type of a target or an extension. *Why:* [Adding a type](types-and-values/adding-a-type.md#an-extension-describes-a-type-once-for-all-parts-of-prisma-orm)
[^POS-98244]: **POS-98244.** The types and tags that an extension adds must have the name of the extension as a prefix, as in `pgvector.Vector(1536)`. *Applies to:* Every extension. Only the family and the target add such names without a prefix, although they can have one, too, as in `pg.enum(…)`. *Why:* [Prisma Schema Language](data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Extensions](extensions.md#an-extension-cant-replace-an-existing-type-or-function), [How a default is written and stored](types-and-values/values-in-the-contract.md#in-a-prisma-schema-the-type-of-a-default-follows-from-how-it-is-written)

In TypeScript, an extension can give its values a type of their own, such as `Vector<1536>`, so that they can't be mixed up with others.[^POS-64305] If an application on a SQL database lacks a codec that its contract names for a column or an enum, creating the client fails.[^POS-71403]

[^POS-64305]: **POS-64305.** An extension may give the values of its type a TypeScript type of their own, so that they can't be mixed up with others. *Applies to:* Every extension, such as `Vector<1536>` of the one for pgvector. *Why:* [Extensions](extensions.md#an-extensions-codecs-convert-values-and-its-middleware-sees-every-query)
[^POS-71403]: **POS-71403.** If the application lacks a codec that its contract names for a column or an enum, this must be an error when the client is created. *Applies to:* Every client for a SQL database. On MongoDB, creating the client fails if the codec of an enum is missing. A value of any other field whose codec is missing reaches the application as the driver gives it.

For a type that neither the target nor an extension knows, the team writes `Raw` with the name that the database gives it, as in `` area Raw(sql`circle`)? ``.[^POS-38374] Prisma ORM creates and verifies the column.[^POS-38374] It passes the values through as they are, so TypeScript shows them as `unknown`, and the ORM client can't filter or sort by them.[^POS-64506] Raw SQL can ([ADR 273](../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).

[^POS-38374]: **POS-38374.** A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column. *Applies to:* SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet. *Why:* [Adding a type](types-and-values/adding-a-type.md#raw-is-for-a-column-type-that-neither-the-target-nor-an-extension-knows)
[^POS-64506]: **POS-64506.** The values of a raw column must be passed through as the driver gives them, with the type `unknown`, and the ORM client must not offer to filter or sort by them. *Applies to:* Every column with the type `Raw`. A raw SQL query can filter and sort by it. *Why:* [Adding a type](types-and-values/adding-a-type.md#raw-is-for-a-column-type-that-neither-the-target-nor-an-extension-knows)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Adding a type](types-and-values/adding-a-type.md): What a target or an extension brings to add a type: the data type, its codecs, the name in the source and the traits, and what a codec may and may not do. Also how a column type can be used that Prisma ORM doesn't know. For example: a codec never relies on what the library of a driver makes of a value. The code to write is in the reference "Codec authoring guide".
- [Choosing a type](types-and-values/choosing-a-type.md): What each convenience type stands for on PostgreSQL, what is the same on other databases and what isn't, which types tools write, how explicit types are named, and what to know about BigNumber, JSON and Temporal. For example: Json is a json column on PostgreSQL, and a jsonb column only with storage: jsonb. Why a field has two kinds of type is on "Types and values".
- [Enums and structured data](types-and-values/enums-and-structured-data.md): How an enum is written, what the contract contains for it and which types its values can have, how MySQL, MariaDB and MongoDB enforce it, what happens with native enum types of PostgreSQL, and how value objects, fields of several types and JSON with a schema are stored and checked. For example: an enum restricts a column of an ordinary type, and is no type itself. Why PostgreSQL gets a check constraint is on "Types and values".
- [Generated values](types-and-values/generated-values.md): How the client generates a value that a query leaves out, such as an id or a time stamp: the attributes, the functions, the types for ids, how often a function runs, how the contract records it, and what is refused. For example: ten orders that one call creates get ten ids, but the same time. In which order the caller, the client and the database supply a value is on "Types and values".
- [How a default is written and stored](types-and-values/values-in-the-contract.md): How a default or another written value gets its type, which types take values of which others, in which form the contract stores numbers, dates and documents, how lists and null are written, and how a default in a database is compared with the contract. For example: a written number has the smallest type into which it fits, and a wider integer column takes it by a cast. Why a data type decides this, and not a codec, is on "Types and values".

**ADR**

- [ADR 030: Result decoding & codecs registry](../../architecture%20docs/adrs/ADR%20030%20-%20Result%20decoding%20%26%20codecs%20registry.md)
- [ADR 131: Codec typing separation: emit-time type map, lane compile-time, runtime registry](../../architecture%20docs/adrs/ADR%20131%20-%20Codec%20typing%20separation.md)
- [ADR 155: Driver/Codec boundary value representation and responsibilities](../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)
- [ADR 157: Execution enums](../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md)
- [ADR 158: Execution mutation defaults](../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md)
- [ADR 168: Postgres JSON and JSONB typed columns](../../architecture%20docs/adrs/ADR%20168%20-%20Postgres%20JSON%20and%20JSONB%20typed%20columns.md)
- [ADR 169: Declared applicability for mutation default generators](../../architecture%20docs/adrs/ADR%20169%20-%20Declared%20applicability%20for%20mutation%20default%20generators.md)
- [ADR 170: Pack-provided type constructors and field presets](../../architecture%20docs/adrs/ADR%20170%20-%20Pack-provided%20type%20constructors%20and%20field%20presets.md)
- [ADR 186: Codec-dispatched type rendering](../../architecture%20docs/adrs/ADR%20186%20-%20Codec-dispatched%20type%20rendering.md)
- [ADR 202: Codec trait system](../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md)
- [ADR 204: Single-Path Async Codec Runtime](../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)
- [ADR 207: Codec call context: per-query `AbortSignal` and column metadata](../../architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)
- [ADR 208: Higher-order codecs for parameterized types](../../architecture%20docs/adrs/ADR%20208%20-%20Higher-order%20codecs%20for%20parameterized%20types.md)
- [ADR 212: AST-bound codec resolution](../../architecture%20docs/adrs/ADR%20212%20-%20AST-bound%20codec%20resolution.md)
- [ADR 241: Scalar types use the authoring type-constructor channel](../../architecture%20docs/adrs/ADR%20241%20-%20Scalar%20types%20use%20the%20authoring%20type-constructor%20channel.md)
- [ADR 251: Target-owned Postgres list framing](../../architecture%20docs/adrs/ADR%20251%20-%20Target-owned%20Postgres%20list%20framing.md)
- [ADR 254: Data types and casts](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)
- [ADR 256: Mutation-default generators are a framework runtime concern](../../architecture%20docs/adrs/ADR%20256%20-%20Mutation-default%20generators%20are%20a%20framework%20runtime%20concern.md)
- [ADR 257: Scalar types are named after the target on every surface](../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)
- [ADR 273: A column of a type no data type claims is a raw column](../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)
- [ADR 275: Client generators are field attributes, and a type alias is expanded into each column](../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)
- [ADR 279: Convenience types choose an explicit type from their arguments](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)
- [ADR 286: Prisma 8 does not fully manage native Postgres enums](../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md)
- [ADR 310: Each generated identifier has a type alias for its column](../../architecture%20docs/adrs/ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)
- [ADR 315: Each target declares the convenience date and time types over its own explicit types](../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)
- [ADR 316: PostgreSQL scalars get convenience types](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)
- [ADR 322: Each target declares the scalar convenience types over its own explicit types](../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)
- [ADR 362: A SQL codec that never waits is used without a promise](../../architecture%20docs/adrs/ADR%20362%20-%20A%20SQL%20codec%20that%20never%20waits%20is%20used%20without%20a%20promise.md)

**Pages of other subjects that concern this one**

- [ADR 114: Extension codecs & branded types](../../architecture%20docs/adrs/ADR%20114%20-%20Extension%20codecs%20%26%20branded%20types.md) (Extensions): An extension brings codecs for its data types, which convert values between database and application, and TypeScript types that tell these values apart, such as `Vector<1536>`. The core contains none of them, and a query plan's identity doesn't depend on a codec's implementation. The codec interface and the error codes in the record no longer hold: ADR 208 describes a codec.
- [ADR 129: Tagged literals write values of data types](../../architecture%20docs/adrs/ADR%20129%20-%20Template-Tagged%20Literals%20for%20Extensions.md) (Prisma Schema Language): Text that Prisma doesn't parse is written as a tag and a string, such as `sql` before a text in backticks. The tag names the data type. Raw SQL, also in indexes, checks and policies, is only written so. TypeScript has the same `sql` tag and gives the same contract. Tags of the family or a target have no prefix, those of extensions do. A database's own default functions get no name in Prisma.
- [ADR 203: Trait-targeted operation arguments](../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md) (Queries): A query operation such as `ilike` can apply to every type with a given trait, such as `textual`, and not only to codecs that it names. A PostgreSQL codec may declare `textual` only if the database accepts its column in `ILIKE`, in `to_tsvector` and in an index on it. Several traits mean all of them. ADR 206 replaced the argument lists: only the field of an operation is declared this way.
- [ADR 205: Postgres cast emission is adapter policy, codec metadata stays descriptive](../../architecture%20docs/adrs/ADR%20205%20-%20SQL%20cast%20emission%20is%20adapter%20policy.md) (Databases): The adapter decides which parameters get a cast in the SQL, such as `$1::vector`, and a codec needs no setting for it. The PostgreSQL adapter lists the types that the database infers reliably, and casts all others, lists and enums included, to the plain name of their data type, without a length or precision. If a query uses a codec that isn't registered, it fails before it is sent.
- [ADR 213: Codec lifecycle hooks](../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md) (Migrations): A codec can add its own operations to a migration when a column that uses it is added, dropped or altered, with the hook `onFieldEvent`. The hook runs only while planning, can't read the database, and adds operations to the application's migration only, after those that change the structure. PostgreSQL and SQLite call it.
- [ADR 258: List cardinality has independent container and element nullability](../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md) (Data contract): Whether a list can be `null` and whether its elements can be are separate: `Foo?[]` allows `null` elements, `Foo[]?` a `null` list. The contract stores this as `many: { elementNullable }`, and refuses the old `many: true`. If elements can't be `null`, PostgreSQL always gets a check, which nobody can waive. A list without this check, or from a Prisma 7 schema, is read as having nullable elements.
- [ADR 314: Code shared by several targets' type implementations lives in one package](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md) (Packages and layering): Value logic that the types of several databases use, such as finding `Temporal` or checking decimal text, lives in `@internal/type-implementations`, in `packages/3-targets/0-shared/`. It depends on no database and no family, and holds no codec classes, SQL or errors: each target keeps its own. It is published inside `@prisma/orm-framework`, so that a process has one copy.
- [ADR 347: An aggregate's result type is contributed per operation and input](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md) (Queries): Each SQL target or extension declares its aggregates and what they return for which input, and may add new ones such as `median`. `count`, and `sum` over fixed-width integers, return a `number` and fail outside the safe range instead of rounding. `countBigInt`, `sumBigInt` and `avgDecimal` are exact.

**Pages that aren't binding**

- [Codec authoring guide](../../reference/codec-authoring-guide.md): How do I write a codec, and the data type that it represents? With complete examples for a plain codec, one with parameters and one with a schema, for PostgreSQL, SQLite and MongoDB. It also explains codecs that wait, values that the database returns as JSON, how a data type is written in the Prisma schema, and what is checked when the parts of a stack are put together.
- [Integer representation types](../../reference/integer-representation-types.md): Which type to choose for an integer column: `BigInt`, `BigInt(as: number)` or, on PostgreSQL, `BigInt(storage: numeric)`. For each, the page shows the stored type, the value that the application reads, what is refused outside the safe range of a `number`, and what aggregates return.
- [How MySQL and MariaDB store, report and compare scalar columns](../../reference/mysql-mariadb-scalar-column-behaviour.md): What MySQL 8.4 and MariaDB 10.11 really do with each type of column, measured in November 2026: the value that the driver reads, how parameters compare, what the catalog and defaults report, keys, JSON in includes, and aggregates. It also lists where the two servers differ. ADR 322 has the decisions that were taken from this.
- [Why Prisma 8 only supports externally-managed native Postgres enums](../../reference/postgres-native-enums.md): Why PostgreSQL's native enum types are hard to change: a new value can't be used in the same transaction, and removing or reordering one rewrites the table. The page explains why Prisma 8 stores an `enum` with a `CHECK` constraint instead, and what it still does for native enums. The decision is ADR 286.
- [Scalar types](../../reference/scalar-types.md): Every scalar type of PostgreSQL, SQLite, MySQL, MariaDB and MongoDB: its name in PSL and TypeScript, its codec id, what the database stores and what the application reads. The page also compares the types across databases and with the names in Prisma 6 and 7, and explains what each type refuses, how defaults are written, and how to work with a `BigNumber`.

<!-- recall:end -->
