---
type: Subject Page
title: "Choosing a type"
description: "Which type you give a field: for an amount, a large number, a moment, a calendar date, a text, a few fixed values, JSON, or a column type that Prisma ORM doesn't know. For each, what your code gets, what can be lost, and what another choice costs. For example: `Json` is a `json` column on PostgreSQL, and one that can be indexed is written `Json(storage: jsonb)`. Why a field has a type for the application and one for the database is explained on Types and values."
x-belongs-to: /design/subjects/types-and-values.md
x-presents: [POS-20206]
---

# Choosing a type

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

You choose the type of a field by what its value is for your application: a number, an amount, a moment, a text.[^POS-55789] For each kind, there is a type to begin with, such as `Decimal` or `DateTime`. It works on every JavaScript platform, without anything to install,[^POS-79129] and decides what your code gets and how the database stores the value.

[^POS-55789]: **POS-55789.** A convenience type, such as `DateTime`, must say what kind of value a field has for the application, and not which column type the database uses. *Scope:* Every convenience type, in a Prisma schema and in TypeScript. The argument `storage` chooses another column type. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)
[^POS-79129]: **POS-79129.** What a convenience type stands for without arguments must work on every JavaScript platform, without anything to install. *Scope:* Every convenience type, so none of them gives `Temporal` without being asked. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)

If this doesn't suit a field, two arguments change it: `as` says what your code gets, and `storage` what the database stores.[^POS-98766] `views BigInt(as: number)`, for example, is a large integer that your code gets as a `number`, and `code String(storage: varchar, length: 12)` a text of at most 12 characters. A combination that doesn't exist is refused where you write it[^POS-68141].

[^POS-98766]: **POS-98766.** A convenience type must be usable by its name alone, and take the argument `storage` for another column type, and `as` for another kind of value in the application if at least one database offers several. *Scope:* Every convenience type. `storage` is there even if a database has only one column type for it. `Int`, `Float`, `String`, `Boolean`, `Bytes` and `Json` have no `as`. The two arguments are the same on every database, except that `Decimal` on SQLite has no `as`. Their values are each database's own. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)
[^POS-68141]: **POS-68141.** Prisma ORM must refuse a combination of arguments of a convenience type that it doesn't offer, where it is written. *Scope:* Every convenience type, such as `BigInt(storage: numeric, as: number)` on PostgreSQL. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)

This page is about PostgreSQL. What differs on other databases is in the [last section](#each-database-has-its-own-column-types-and-arguments), and all types of all databases are in the reference [Scalar types](../../../reference/scalar-types.md).

## Begin with the plain type, and add arguments only for a reason

You begin with a type by its name alone, and only for a document do we recommend one with an argument, `Json(storage: jsonb)`.[^POS-20206] The last column says for which reason you usually take something else:

[^POS-20206]: **POS-20206.** `Json` without arguments must stand for a `json` column on PostgreSQL, and `Json(storage: jsonb)` for a `jsonb` column. *Scope:* PostgreSQL, in a contract source for Prisma 8. In a Prisma 7 schema, `Json` is a `jsonb` column, so it becomes `Json(storage: jsonb)` when the team moves to a Prisma 8 schema, but `Json @db.Json` is a `json` column and becomes `Json`. A `jsonb` column would suit most applications better, because it can be compared and indexed. *Explained in:* [Types and values](../types-and-values.md#use-a-value-object-if-you-know-the-fields-and-otherwise-json)

| The value is | Type | Your code gets | Column | You take something else if |
| --- | --- | --- | --- | --- |
| an ordinary integer | `Int` | `number` | `int4` | it may pass two billion: `BigInt`[^POS-83166] |
| a large integer | `BigInt` | JavaScript's `bigint`[^POS-90240] | `int8` | your code needs a `number`, and no value passes 2^53 − 1: `as: number`.[^POS-36737] It may pass 64 bits: `storage: numeric` |
| a decimal number | `Decimal` | `BigNumber`[^POS-69697] | `numeric` | you only print it: `as: string` |
| a measured number | `Float` | `number` | `float8` | every digit counts: `Decimal` |
| a text | `String` | `string` | `text` | the database is to limit its length: `storage: varchar, length: 12` |
| yes or no | `Boolean` | `boolean` | `bool` | |
| bytes | `Bytes` | `Uint8Array` | `bytea` | |
| a document whose fields you don't know | `Json(storage: jsonb)` | a JSON value | `jsonb` | the text has to stay as it was written: `Json` alone[^POS-20206] |
| a moment | `DateTime` | JavaScript's `Date`[^POS-69131] | `timestamptz(3)`[^POS-83581] | you need more digits than milliseconds: `as: temporal` or `as: string` |
| a calendar date | `Date` | text, such as `"2027-03-14"`[^POS-40743] | `date` | you calculate with it: `as: temporal` |
| a time of day | `Time` | text | `time` | the same |
| a duration | `Duration` | text, such as `"PT1H30M"` | `interval` | you need its parts: `as: parts`[^POS-297292] |

[^POS-83166]: **POS-83166.** `BigInt` must be a convenience type of its own beside `Int`, and not an `Int` with another storage. *Scope:* Every database.
[^POS-90240]: **POS-90240.** A field of the type `BigInt` must be read as a JavaScript `bigint`. *Scope:* Every database, unless the team writes `as: number`. *Explained in:* [Types and values](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-36737]: **POS-36737.** With `BigInt(as: number)`, a value that is too large for a `number` to hold exactly must be an error, when it is read and when it is written. *Scope:* Every database that offers this choice. *Explained in:* [Types and values: A data type can have several codecs](../types-and-values.md#a-data-type-can-have-several-codecs), [Types and values: `Decimal` is read exactly, but can be rounded when written](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-69697]: **POS-69697.** A field of the type `Decimal` must be read as a `BigNumber`. *Scope:* Every database except SQLite, where it is text, unless the team writes `as: string`. *Explained in:* [Types and values](../types-and-values.md), [Types and values: `Decimal` is read exactly, but can be rounded when written](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-69131]: **POS-69131.** A field of the type `DateTime` must be read as a JavaScript `Date`. *Scope:* Every database, unless the team writes `as: temporal` or `as: string`. *Explained in:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-83581]: **POS-83581.** A `DateTime` column must by default store three digits after the second if the field is read as a JavaScript `Date`, and six if it is read as text or `Temporal`. *Scope:* PostgreSQL, MySQL and MariaDB, unless the team writes `precision`. SQLite and MongoDB always store three. *Explained in:* [Types and values: A convenience type names the kind of value, not the column type](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type), [Types and values: `DateTime` is read as a JavaScript `Date`, and calendar dates as text](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-40743]: **POS-40743.** Fields of the types `Date`, `Time` and `Duration` must be read as text in ISO 8601. *Scope:* Every database, unless the team chooses another value with `as`. *Explained in:* [Types and values](../types-and-values.md), [Types and values: `DateTime` is read as a JavaScript `Date`, and calendar dates as text](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-297292]: **POS-297292.** On PostgreSQL, `Int` must stand for an `int4` column, `BigInt` for `int8`, `Decimal` for `numeric`, `Float` for `float8`, `String` for `text`, `Boolean` for `bool`, `Bytes` for `bytea`, `DateTime` for `timestamptz(3)`, `Date` for `date`, `Time` for `time`, and `Duration` for `interval`. *Scope:* The convenience types without arguments. For `Json`, POS-20206 says it. The application gets an `Int` and a `Float` as a `number`, a `String` as a `string`, a `Boolean` as a `boolean`, and `Bytes` as a `Uint8Array`.

A model with some of these types looks like this:

```prisma
enum OrderStatus {
  open
  paid
  shipped
}

model Order {
  id        Uuid        @id @onCreate(uuid(7))
  price     Decimal(precision: 10, scale: 2)
  views     BigInt(as: number) @default(0)
  paidAt    DateTime?
  deliverOn Date?
  code      String(storage: varchar, length: 12)
  status    OrderStatus @default(open)
  payment   Json(storage: jsonb)?
}
```

Names such as `Decimal` and `DateTime` are *[convenience types](../../glossary.md#convenience-type)*. Each stands for exactly one *[explicit type](../../glossary.md#explicit-type)*, which leaves nothing open, such as `TimestamptzJsDate(3)` for `DateTime`.[^POS-97023] You can also write an explicit type directly[^POS-39405] ([how they are named](adding-a-type.md#an-explicit-type-is-named-after-its-column-type)). Some have no convenience type, because their name already says what the value is: `Uuid`, `Inet` for an internet address, and `Money`.[^POS-21661] Your code gets all three as text.[^POS-492992] The table leaves out a few choices for smaller or older columns: `Int(storage: int2)`, `Float(storage: float4)`, `String(storage: char)` and `Time(storage: timetz)`.

[^POS-97023]: **POS-97023.** A convenience type with its arguments must stand for exactly one explicit type, which leaves nothing open. *Scope:* Every use of a convenience type on a given database. *Explained in:* [Glossary](../../glossary.md#convenience-type), [Types and values](../types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field)
[^POS-39405]: **POS-39405.** A team may write an explicit type directly in place of a convenience type. *Scope:* Every contract source for Prisma 8, in a Prisma schema and in TypeScript. The schema of an earlier Prisma version has only the types of that version. *Explained in:* [Types and values](../types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field)
[^POS-21661]: **POS-21661.** A type whose explicit name already says what kind of value it has should have no convenience type. *Scope:* For example `Uuid`, `Inet` and `Money` on PostgreSQL.
[^POS-492992]: **POS-492992.** On PostgreSQL, the application must get a `Uuid`, an `Inet` and a `Money` as text. *Scope:* Fields of these three types.

Arguments such as `precision`, `scale` and `length` go to the explicit type, and are written with their names. One that it doesn't take is an error.[^POS-50811]

[^POS-50811]: **POS-50811.** Arguments of a convenience type other than `storage` and `as` must be passed on to the explicit type, and one that this type doesn't take must be an error. *Scope:* Every convenience type, such as `precision`, `scale` and `length`.

## `Decimal` is read exactly, and `Money` depends on a database setting

Your code gets a `Decimal` as a `BigNumber`, an object that has every digit of the value in the database.[^POS-69697] The column of `price Decimal(precision: 10, scale: 2)` has two digits after the point. If you write a value with more, the database rounds it, and you get no error.[^POS-27410] `Decimal` without arguments has no such limit on PostgreSQL, so nothing is rounded to cents there. What the other databases do is in the [last section](#each-database-has-its-own-column-types-and-arguments).

[^POS-27410]: **POS-27410.** If the application writes a decimal with more digits after the point than the column has, the database rounds it, and Prisma ORM doesn't refuse it. *Scope:* PostgreSQL, MySQL and MariaDB. On MySQL and MariaDB, the codec refuses a value with more than 30 digits after the point, or fewer if the column has more than 35 digits before it. A default with too many digits is refused on all of them. *Explained in:* [Types and values: The codec converts values to the database's form and back](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back), [Types and values: `Decimal` is read exactly, but can be rounded when written](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written), [Adding a type](adding-a-type.md#a-codec-works-with-every-driver-and-writes-no-sql)

`BigNumber` is a class of the library `bignumber.js`. You import it from the package for your database, as in `import { BigNumber } from '@prisma/orm-postgres/runtime'`, on MongoDB from `@prisma/orm-mongo/bson`, and a `Decimal` field takes only values of this class.[^POS-75383] This is what you need to know of it:

[^POS-75383]: **POS-75383.** The package for the database must export `BigNumber`, and a `Decimal` field must take only values of this class. *Scope:* Every database on which `Decimal` gives a `BigNumber`. With `as: string`, the field takes text.

- `plus`, `minus` and `times` are exact. `div` rounds to 20 digits after the point, unless you set another number.[^POS-184939]
- You compare two values with `eq` or `lt`, and not with `===` or `<`.[^POS-636459]
- It keeps no zeros at the end: `1.50` becomes `1.5`. With `as: string`, you get the text as the database has it.[^POS-389419]
- `toFixed()` prints all digits. `toString()` and `JSON.stringify` write very large and very small numbers with an exponent, such as `1e+21`.[^POS-324698]
- `toNumber()` rounds[^POS-745874].

[^POS-184939]: **POS-184939.** `div` of a `BigNumber` rounds to 20 digits after the point, so an application that needs another number has to set it. *Scope:* Every value of a `Decimal` field that is read as a `BigNumber`. `plus`, `minus` and `times` are exact.
[^POS-636459]: **POS-636459.** An application has to compare two values of a `Decimal` field with methods such as `eq` and `lt`, and not with `===` or `<`. *Scope:* Every field that is read as a `BigNumber`.
[^POS-389419]: **POS-389419.** An application that needs the zeros at the end of a decimal number has to read the field with `as: string`. *Scope:* Every `Decimal` field on databases that offer `as`, because a `BigNumber` makes `1.5` of `1.50`. As text, the value is as the database has it.
[^POS-324698]: **POS-324698.** An application that needs all digits of a `BigNumber` as text must call `toFixed()`, because `toString()` and `JSON.stringify` write very large and very small numbers with an exponent. *Scope:* Every value of a `Decimal` field that is read as a `BigNumber`. The other two write `1e+21`, for example.
[^POS-745874]: **POS-745874.** An application should not use `toNumber()` of a `BigNumber` where every digit counts, because it rounds. *Scope:* Every `Decimal` field that is read as a `BigNumber`. Prisma ORM itself never calls it.

A `Float` isn't exact, in the database already. So it suits measured values, and no amounts[^POS-528238].

[^POS-528238]: **POS-528238.** A team should not use `Float` for amounts, because it isn't exact, not even in the database. *Scope:* Every database. It suits measured values, and `Decimal` suits amounts.

**`Money` is PostgreSQL's own type for amounts, and needs a check before you use it.** Your code gets text with two digits after the point, such as `-1234.56`, so you can't calculate with it. PostgreSQL prints such amounts as its setting `lc_monetary` says, and Prisma ORM can read them only in the form `$1,234.56`[^POS-18073]:

[^POS-18073]: **POS-18073.** If an amount of the type `money` arrives in another form than `$1,234.56`, reading it must fail with an error that says what has to be set. *Scope:* PostgreSQL. `-$1,234.56` and a plain number such as `12.50` can be read, too. *Explained in:* [How a default is written and stored](values-in-the-contract.md#prisma-orm-can-read-money-only-in-the-form-123456)

- **If the setting prints another form,** such as `1.234,56 €`, each read fails, and the error says what to set.[^POS-18073]
- **If its currency doesn't have two digits after the point,** such as the Japanese yen, amounts can be stored wrongly when they are written. If you correct the setting afterwards, these rows are read as other amounts than you have written, without an error.[^POS-716732]

[^POS-716732]: **POS-716732.** If the currency of `lc_monetary` doesn't have two digits after the point, the database can store an amount wrongly without an error, and correcting the setting afterwards changes how the existing rows are read. *Scope:* PostgreSQL, for columns of the type `money`, for example with the Japanese yen. *Explained in:* [How a default is written and stored](values-in-the-contract.md#prisma-orm-can-read-money-only-in-the-form-123456)

So the setting has to be right before the first write. The values `C`, `POSIX` and `en_US` are right. You can set it for the role with which your application logs in: `ALTER ROLE … SET lc_monetary = 'C'`. Prisma ORM doesn't set it, because some connection poolers refuse a connection that asks for it[^POS-87923] ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).

[^POS-87923]: **POS-87923.** The client must not change the setting `lc_monetary`, and the team has to make sure that the database prints amounts as in `$1,234.56`. *Scope:* PostgreSQL, for columns of the type `money`, because some poolers refuse a connection that asks for the setting. `C`, `POSIX` and `en_US` print this form. It has to be right before the first write. The commands of Prisma ORM set `lc_monetary=C` themselves when they read a schema or run a migration. *Explained in:* [How a default is written and stored](values-in-the-contract.md#prisma-orm-can-read-money-only-in-the-form-123456)

## `BigInt` is for integers that may pass two billion

For an id or a counter that may pass 2.1 billion, where the 32 bits of an `Int` end, you write `BigInt`.[^POS-83166] Your code gets JavaScript's `bigint`.[^POS-90240] This has one cost that you meet early: `JSON.stringify` refuses a `bigint`.[^POS-277728]

[^POS-277728]: **POS-277728.** An application has to convert a `bigint` before it writes it as JSON, because `JSON.stringify` refuses it. *Scope:* Every `BigInt` field that is read as a `bigint`. *Explained in:* [Types and values](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)

If your code needs a `number`, you write `views BigInt(as: number)`. This works up to 2^53 − 1. A larger value is an error, when it is read and when it is written, and is never rounded.[^POS-36737]

For integers of any size, there is `BigInt(storage: numeric)`, which your code also gets as a `bigint`[^POS-479544].

[^POS-479544]: **POS-479544.** On PostgreSQL, `BigInt(storage: numeric)` must hold integers of any size, which the application gets as a `bigint`. *Scope:* PostgreSQL. It can't be combined with `as: number` (POS-68141).

## `DateTime` is for a moment, and `Date` for a calendar day

`DateTime` is a moment, such as the time of a payment, which is the same everywhere in the world. Your code gets a JavaScript `Date`.[^POS-69131]

**A JavaScript `Date` has only milliseconds.** If a column stores more digits after the second, as with `DateTime(precision: 6)` or in a column that you already have, the others are dropped when your code reads the value, without an error.[^POS-85659] If you write this value back, they are gone in the database, too[^POS-617057].

[^POS-85659]: **POS-85659.** A codec for a JavaScript `Date` must drop digits below a millisecond when it reads a row. *Scope:* Columns that store more than three digits after the second. A default with such digits is refused. *Explained in:* [Types and values: `Decimal` is read exactly, but can be rounded when written](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written), [Types and values: `DateTime` is read as a JavaScript `Date`, and calendar dates as text](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text), [Adding a type](adding-a-type.md#a-codec-works-with-every-driver-and-writes-no-sql)
[^POS-617057]: **POS-617057.** If an application writes back a moment that it has read as a JavaScript `Date`, the digits below a millisecond are lost in the database, too. *Scope:* Columns that store more than three digits after the second, such as `DateTime(precision: 6)`. With `as: string` or `as: temporal`, no digit is lost.

A day in the calendar isn't a moment. As a JavaScript `Date`, a day of delivery could become the day before, depending on the time zone. So `deliverOn Date?` gives you text, such as `"2027-03-14"`, and a JavaScript `Date` isn't offered for it.[^POS-45872] `Time` and `Duration` are text, too,[^POS-40743] because not every JavaScript platform has types for them[^POS-79129][^POS-14000].

[^POS-45872]: **POS-45872.** Prisma ORM must not offer to read a calendar date or a time of day as a JavaScript `Date`. *Scope:* The types `Date` and `Time` on every database, because the time zone could change the day. *Explained in:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-14000]: **POS-14000.** The types for dates and times that a team gets by default must not need `Temporal`. *Scope:* Convenience types such as `DateTime` and `Date`. Only a type that is read as a `Temporal` value needs it, and the team has to choose it.

**With `as: string` or `as: temporal`, a `DateTime` gets another column.** The column of a `DateTime` has three digits after the second, and with these two choices six. If you change an existing field and want to keep its column, you add `precision: 3`[^POS-83581].

`as: temporal` gives you values of `Temporal`, newer JavaScript types for dates and times. Your platform needs a global `Temporal` to read such values, and to generate them with `now()`. Where it is missing, you load a polyfill, or this fails.[^POS-21259] Test this in production mode. A development server may load code of Prisma ORM's commands, which bring a polyfill of their own, and then hides that yours is missing[^POS-890440].

[^POS-21259]: **POS-21259.** If a value is to be read or generated as `Temporal` and neither a global `Temporal` nor the substitute of the commands is there, this must fail with an error that says so. *Scope:* Applications on a platform without `Temporal`, which have to load a polyfill. A process that also loads code of the commands, such as a development server, has their substitute and doesn't fail. To write a value that the application gives, none is needed. *Explained in:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-890440]: **POS-890440.** A team that uses `Temporal` should test its application in production mode, because a development server can hide that the polyfill is missing. *Scope:* Applications on a platform without `Temporal`. A development server may load code of the commands, which bring a substitute of their own.

`storage: timestamp` is for columns that you already have, such as those that Prisma 7 has created for `DateTime`. Such a column has no time zone, and Prisma ORM reads and writes it as UTC[^POS-305317].

[^POS-305317]: **POS-305317.** `DateTime(storage: timestamp)` is meant for columns that exist already, and Prisma ORM must read and write such a column as UTC. *Scope:* PostgreSQL, MySQL and MariaDB, for example for the columns that Prisma 7 has created for `DateTime`. Such a column on PostgreSQL has no time zone.

## `String` has no maximum length on PostgreSQL

If the database is to refuse longer texts, you write `code String(storage: varchar, length: 12)`. `String(length: 12)` alone is refused, because a `text` column has no length[^POS-50811].

For an id, there are types of their own. For a UUID, `Uuid` takes less space than text, and the database refuses what isn't one.[^POS-88338] For the other kinds of ids that the client can generate, there are types such as `Ulid` ([Generated values](generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)).

[^POS-88338]: **POS-88338.** On PostgreSQL, a UUID should be stored in a column of the type `Uuid`, and not as text. *Scope:* PostgreSQL. A `Uuid` takes less space, and the database refuses what isn't a UUID. With `uuid(7)`, new ids are also added at the end of the index. *Explained in:* [Generated values](generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)

## A field with a few fixed values is an `enum`

If a field has only a few values, such as the status of an order, you declare them as an `enum`, and take its name as the type, as `OrderStatus` in the model above. TypeScript then knows the values,[^POS-67126] and on PostgreSQL the database refuses all others, in the tables that Prisma ORM manages.[^POS-41467] If another value is in the column all the same, for example in a table that Prisma ORM doesn't manage, a query returns it as it is, although the TypeScript type doesn't show it.[^POS-181529] The column has an ordinary type, here `text`.[^POS-89276] You can add or remove a value later with an ordinary change to the table[^POS-152354] ([Enums, lists and structured data](enums-and-structured-data.md)).

[^POS-67126]: **POS-67126.** TypeScript must report a value that isn't one of an enum's while the code is written. *Scope:* Every enum, except those of a type that keeps how a value was written, such as a decimal that is read as text. *Explained in:* [Enums, lists and structured data: Enums, lists and structured data](enums-and-structured-data.md#enums-lists-and-structured-data), [Enums, lists and structured data: Most databases enforce the values of an enum](enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)
[^POS-41467]: **POS-41467.** On PostgreSQL, a check constraint must enforce an enum. *Scope:* Enums that are written with `enum` in a contract source for Prisma 8, in the tables that Prisma ORM manages in full. A native enum type enforces its values itself, and an `enum` in a Prisma 7 schema is one. *Explained in:* [Glossary](../../glossary.md#enum), [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum), [Enums, lists and structured data: Enums, lists and structured data](enums-and-structured-data.md#enums-lists-and-structured-data), [Enums, lists and structured data: Most databases enforce the values of an enum](enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)
[^POS-181529]: **POS-181529.** If the column of an enum has a value that the enum lacks, the application gets it as it is, although the TypeScript type doesn't show it. *Scope:* Every SQL database, for example in a table that Prisma ORM doesn't manage. *Explained in:* [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum)
[^POS-89276]: **POS-89276.** An enum must be no type of its own, but restrict the values of a column with an ordinary type. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project, so the code that works with columns and codecs needs no special case. On MySQL and MariaDB, the column of an enum with text as its values has the database's own type `enum`. In a Prisma 7 schema, `enum` describes a native enum type of PostgreSQL. *Explained in:* [Glossary](../../glossary.md#enum), [Enums, lists and structured data](enums-and-structured-data.md), [Enums, lists and structured data: Each enum value can have its own name in your application](enums-and-structured-data.md#each-enum-value-can-have-its-own-name-in-your-application)
[^POS-152354]: **POS-152354.** A team must be able to add or remove a value of an enum later with an ordinary change to the table. *Scope:* Every enum that is written with `enum` in a contract source for Prisma 8 on a SQL database. To the values of a native enum type of PostgreSQL, a planned migration can only append one (POS-18997). *Explained in:* [Enums, lists and structured data](enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)

## JSON that you index or compare needs `Json(storage: jsonb)`

PostgreSQL has two column types for JSON, and only one of them can be indexed:[^POS-20206]

- **`Json(storage: jsonb)`** can be compared, indexed and made unique. Spaces and the order of the keys are lost, and of two equal keys, only the last remains. It suits most applications better.[^POS-20206]
- **`Json`** is a `json` column. It keeps the text as it was written, and can't be compared, indexed or made unique[^POS-324822].

[^POS-324822]: **POS-324822.** A document whose text has to stay as it was written must have the type `Json` on PostgreSQL, and not `Json(storage: jsonb)`. *Scope:* PostgreSQL, because a `jsonb` column loses the spaces and the order of the keys, and of two equal keys keeps only the last. A `json` column can't be compared, indexed or made unique.

`Json` alone still means `json`, because `json` is the exact name of that type in PostgreSQL, and because existing models with `Json` would otherwise get another column ([ADR 316](../../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)). In a Prisma 7 schema, `Json` was a `jsonb` column, so it becomes `Json(storage: jsonb)`. Only `Json @db.Json` was a `json` column, and becomes `Json`.[^POS-20206]

JSON is for data whose fields you don't know, such as the answer of a payment provider. If you know the fields, as with an address, you describe the data as a *[value object](../../glossary.md#value-object)*, and TypeScript knows them ([Enums, lists and structured data](enums-and-structured-data.md#a-value-object-is-a-jsonb-column-on-postgresql)).[^POS-15028]

[^POS-15028]: **POS-15028.** A value object must be described once, with a type for each of its fields, so that TypeScript knows them. *Scope:* Data with known fields, on every database. Data whose fields aren't known is JSON. *Explained in:* [Types and values](../types-and-values.md#use-a-value-object-if-you-know-the-fields-and-otherwise-json)

A document can also be `null` in JSON. In the column, this isn't the same as no value, but your code may get `null` for both.[^POS-13569]

[^POS-13569]: **POS-13569.** The value `null` inside a JSON column is a value, and must not be taken for `NULL` in SQL, which means that the column has no value. *Scope:* `json` and `jsonb` columns on PostgreSQL. This is about what the column contains, and no promise that the application can tell the two apart when it reads them.

## `Raw` is for a column type that Prisma ORM doesn't know

`Raw` is for a type that neither the target of your database nor an extension knows, so first look whether an [extension](../extensions.md) has it. If the column only has to exist, you write `Raw` with the name that the database gives the type, on SQL databases only[^POS-38374]:

[^POS-38374]: **POS-38374.** A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column. *Scope:* SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet. *Explained in:* [Glossary](../../glossary.md#raw-column), [Principles](../../principles.md#high-level-abstractions-must-have-escape-hatches), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions), [Adding a type](adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)

```prisma
area Raw(sql`circle`)?
```

Prisma ORM creates and verifies the column.[^POS-38374] It doesn't interpret its values: your code gets them as the database gives them, with the type `unknown`, and the ORM client can't filter or sort by them. Raw SQL can.[^POS-64506] If you want more, [write an extension that adds the type](adding-a-type.md).

[^POS-64506]: **POS-64506.** The values of a raw column must be passed through as the driver gives them, with the type `unknown`, and the ORM client must not offer to filter or sort by them. *Scope:* Every column with the type `Raw`. A raw SQL query can filter and sort by it. *Explained in:* [Glossary](../../glossary.md#raw-column), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions), [Adding a type](adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)

You have to write the name in full, as the database prints it: `integer`, for example, and not the short form `int4` that the table above has.[^POS-38374] If the name is wrong, `contract emit` doesn't notice it.[^POS-82129] The migration then fails, and `db verify` names the right one.[^POS-55684]

[^POS-82129]: **POS-82129.** Prisma ORM must refuse the text in `Raw` if it doesn't have the form of a single type name. *Scope:* Every contract source, also the schema of a Prisma 7 project with `Unsupported`. The name can have a schema before it, parameters in parentheses, and one `[]` at the end. Only the form is checked, not whether the type exists. *Explained in:* [Adding a type](adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)
[^POS-55684]: **POS-55684.** If the type of a raw column is a type name but not in the form that the database prints, `contract emit` must accept it, and the check after the migration must fail. *Scope:* Every raw column, such as `int4` instead of `integer` on PostgreSQL. `db verify` names the text to write. On SQLite, this can't happen in a table that a migration creates, because SQLite reports the type as the migration has written it. *Explained in:* [Adding a type](adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)

`Raw` exists so that a project with such a column can use Prisma ORM at all ([ADR 273](../../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).[^POS-38374]

## If you change a type later, check whether the column changes, too

`migration plan` keeps your data, or asks you before some of it could be lost.[^POS-70927] What it does depends on the change:

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Scope:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

| You change | What happens |
| --- | --- |
| only `as`, as from `Decimal` to `Decimal(as: string)`, but not of a `DateTime` | The column stays. The migration has no operations, because only the contract has changed[^POS-31793] |
| `as` of a `DateTime` from the default to `string` or `temporal` | The column gets six digits after the second, unless you add `precision: 3`. All values stay, and you aren't asked[^POS-83581] |
| `as` of a `DateTime` back to the default | The column gets three digits again, unless you add `precision: 6`. You are asked, because digits could be lost |
| to a type that keeps every value, such as `Int` to `BigInt`, `Float(storage: float4)` to `Float`, or a number to `String` | The migration changes the column, and all values stay. You aren't asked |
| to any other type or `storage`, such as `Json` to `Json(storage: jsonb)`, `Float` to `Decimal`, or `String` to `Int` | You are asked, because values could be lost. This is so even for some changes that lose nothing, such as `Int` to `Decimal`[^POS-419355] |
| to a smaller `length`, `precision` or `scale` | You are asked, because values could be cut or rounded |

[^POS-31793]: **POS-31793.** Another codec for the same data type must change neither the stored default nor the column. *Scope:* Every column. If the choice of another value also changes a parameter, as with `DateTime(as: string)`, the column changes. *Explained in:* [Types and values](../types-and-values.md#a-data-type-can-have-several-codecs)
[^POS-419355]: **POS-419355.** `migration plan` may change the type of a column without a question only if the new type keeps every value. *Scope:* PostgreSQL and SQLite, for example from `Int` to `BigInt`, from `Float(storage: float4)` to `Float`, or from a number to `String`. It asks about every other change, also about a smaller `length`, `precision` or `scale`, and even about some that lose nothing, such as `Int` to `Decimal`. *Explained in:* [Planning a migration](../migrations/planning.md#migration-plan-asks-only-about-changes-that-can-lose-data)

If you are asked, you have two answers. Say that `code` becomes an `Int`:

- **With `--convert Order.code`,** you write yourself how the values are converted, in the file of the migration.[^POS-22176][^POS-70363]
- **With `--delete Order.code`,** you accept a loss. The values aren't deleted: the database converts them itself. It cuts a text that is too long for the new `length`, and rounds a number that has too many digits after the point. If it can't convert a value, such as `abc` to an integer, the migration fails[^POS-378230] ([Planning a migration](../migrations/planning.md)).

[^POS-22176]: **POS-22176.** The planner may leave a placeholder only where `--backfill`, or `--convert` for a field, asks for a query or a value. *Scope:* Every target. Every other operation that it writes is complete. *Explained in:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [Planning a migration](../migrations/planning.md#--convert-and---backfill-leave-a-place-for-your-own-code)
[^POS-70363]: **POS-70363.** `--backfill`, and `--convert` for a field, may be accepted only by `migration plan`. *Scope:* Every target that plans them. `db update` refuses both, because the user has to write the conversion or the value in a migration file. It accepts `--convert` for a variant. *Explained in:* [Glossary](../../glossary.md#statement-migration), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Planning a migration](../migrations/planning.md#db-init-and-db-update-plan-from-the-live-database)
[^POS-378230]: **POS-378230.** If a team accepts the change of a column's type with `--delete`, the database must convert the values itself, and none is deleted. *Scope:* PostgreSQL and SQLite. On PostgreSQL, the database cuts a text that is too long for the new `length`, and rounds a number with too many digits after the point. If it can't convert a value, such as `abc` to an integer, the migration fails. If the author knows a better conversion, they pass `--convert` (POS-148554).

On MySQL and MariaDB, `migration plan` refuses to change the type of a column. You write such a migration by hand, beginning with `migration new`[^POS-842986].

[^POS-842986]: **POS-842986.** On MySQL and MariaDB, the author has to write a migration that changes the type of a column by hand, because `migration plan` refuses to plan it. *Scope:* MySQL and MariaDB, beginning with `migration new`. *Explained in:* [Planning a migration](../migrations/planning.md#migration-plan-asks-only-about-changes-that-can-lose-data)

## Each database has its own column types and arguments

A convenience type means the same everywhere, and for dates and times, your code also gets the same kind of value.[^POS-39599] But each database has its own column types, and its own values for `storage` and `as`[^POS-81167] ([ADR 315](../../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md), [ADR 322](../../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).

[^POS-39599]: **POS-39599.** A convenience type must mean the same kind of value on every database. *Scope:* Every convenience type. For dates and times, the application also gets the same kind of value on each. For other types it can get another one: a `Decimal`, for example, is text on SQLite (POS-69697). How the value is stored, and what happens where the databases differ, can be different, too. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)
[^POS-81167]: **POS-81167.** The target must decide for which explicit type a convenience type stands. *Scope:* Every convenience type on every database, because no column type exists in all of them. *Explained in:* [Types and values](../types-and-values.md#a-convenience-type-names-the-kind-of-value-not-the-column-type)

**Only PostgreSQL has these choices:** `Json(storage: jsonb)`, `BigInt(storage: numeric)`, `Money`, `Inet`, `Duration(as: parts)`, and the smaller or older column types `int2`, `float4`, `char` and `timetz` as `storage`[^POS-845449].

[^POS-845449]: **POS-845449.** Of the databases that Prisma supports, only PostgreSQL offers `Json(storage: jsonb)`, `BigInt(storage: numeric)`, `Money`, `Inet`, `Duration(as: parts)`, and `int2`, `float4`, `char` and `timetz` as `storage`. *Scope:* Convenience types and their arguments.

For the other choices on this page, this is what differs. What isn't in the table is written as on PostgreSQL:

| Choice | SQLite | MySQL and MariaDB | MongoDB |
| --- | --- | --- | --- |
| `Uuid` with `@onCreate(uuid(7))` | there is no `Uuid`. `sql.UuidString` stores the id as text[^POS-453590] | the same as on SQLite | `Uuid` exists, but the client can't generate one.[^POS-13722] The usual id is an `ObjectId`, which the database fills in[^POS-91106] |
| other generated ids, such as `Ulid` | `sql.Ulid`[^POS-91075] | `sql.Ulid`[^POS-91075] | don't exist[^POS-13722] |
| `Int` | 64 bits in the database, but your code gets at most 2^53 − 1[^POS-620304] | the same as on PostgreSQL | the same as on PostgreSQL |
| `Decimal` | stored as text with all its digits. Your code gets a `string`, so there is no `as`. You can filter only by equal text, and can't sort or add up[^POS-729678] | `decimal(65,30)` without arguments[^POS-83085] | up to 34 significant digits. Most longer values are refused, and a few are rounded without an error[^POS-21304] |
| `precision` and `scale` of a `Decimal` | don't exist[^POS-175556] | write both, because `Decimal(precision: 10)` is refused.[^POS-83085] Too many digits after the point are rounded, as on PostgreSQL, but more than 30 are refused[^POS-27410] | don't exist[^POS-175556] |
| `String` | no `length`, and no `storage: varchar`[^POS-175556] | `varchar(191)`, because MySQL can't index a `text` column as a whole.[^POS-55407] For longer texts, write a `length`, or `String(storage: text)` for up to 65,535 bytes, which can't be an `@id`, nor `@unique` on MySQL[^POS-616453] | no `length`, and no `storage: varchar`[^POS-175556] |
| `enum` | nothing refuses other values[^POS-94266] | the database refuses other values if the enum consists of texts, in strict mode, which is the default. For an enum of integers, nothing does[^POS-17520] | the ORM client refuses other values,[^POS-98653] and in the collections that Prisma ORM manages, a validator does, too[^POS-89680] |
| `Json` | stored as text[^POS-368538] | can't be compared or sorted[^POS-826681] | takes only JSON values. `Bson` takes everything that MongoDB can store, such as an `ObjectId`[^POS-15510] |
| a value object | the database doesn't check its fields[^POS-948741] | the same as on SQLite | a document inside the document. In the collections that Prisma ORM manages, a validator checks it[^POS-28549] |
| `DateTime` | stored as text in UTC,[^POS-368538] always with three digits after the second.[^POS-83581] There is no `precision` and no `storage: timestamp`, and `as: string` and `as: temporal` bring no more digits[^POS-175556] | three or six digits, as on PostgreSQL.[^POS-83581] More digits than the column has are cut, and not rounded into the next second. Digits below a microsecond are refused.[^POS-11015] `storage: timestamp` takes only moments from 1970 to January 2038, and others are refused when they are written[^POS-373578] | always three digits after the second, with the same limits as on SQLite[^POS-83581][^POS-175556] |
| `Date` | stored as text[^POS-368538] | the same as on PostgreSQL | a date at midnight in UTC. Another time is an error when it is read[^POS-38212] |
| `Time` | stored as text, always with three digits after the second[^POS-574757] | six digits after the second. More are cut, as for a `DateTime`[^POS-574757] | stored as text, always with three digits after the second[^POS-574757] |
| `Duration` | stored as text.[^POS-54770] `PT60M` and `PT1H` aren't equal, as they are on PostgreSQL[^POS-60178] | the same as on SQLite | the same as on SQLite |
| `Raw` | the same as on PostgreSQL | `include` can't load such a column[^POS-38374] | doesn't exist[^POS-38374] |
| `@default` | the same as on PostgreSQL | the same as on PostgreSQL | is refused, because the database fills in no default values[^POS-67151] |

[^POS-453590]: **POS-453590.** On a SQL database without a type for UUIDs, a generated id must be stored as text, with a type such as `sql.UuidString` or `sql.Ulid`. *Scope:* SQLite, MySQL and MariaDB, which have no `Uuid`. POS-91075 lists these types.
[^POS-13722]: **POS-13722.** On SQL databases, the client must be able to generate values with `now`, `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid`, and on MongoDB with `now`. *Scope:* `@onCreate` and `@onUpdate`. A package can add other functions. *Explained in:* [Generated values](generated-values.md#oncreate-and-onupdate-name-the-function-that-generates-a-value)
[^POS-91106]: **POS-91106.** Only an `ObjectId` may be left out as an ID, and TypeScript must ask for an ID of any other type unless it is generated. *Scope:* MongoDB, which fills in an `ObjectId` itself. *Explained in:* [MongoDB](../databases/mongodb.md#mongodb-enforces-no-references-and-fills-in-no-default-values)
[^POS-91075]: **POS-91075.** Each kind of generated id in text form must have a type alias that stands for a column of the right length, such as `Ulid` for `Char(26)`. *Scope:* SQL databases: `Ulid`, `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`. On SQLite, MySQL and MariaDB, the names begin with `sql.`. *Explained in:* [Generated values](generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)
[^POS-620304]: **POS-620304.** On SQLite, an `Int` must be stored in up to 64 bits, but the application can read and write only values up to 2^53 − 1. *Scope:* SQLite, because the application gets a `number`. A larger value is refused. On the other databases, an `Int` has 32 bits.
[^POS-729678]: **POS-729678.** On SQLite, a `Decimal` must be stored as text with all its digits, so a query can filter only by equal text, and can't sort or add up. *Scope:* SQLite, which has no exact decimal type. The application gets a `string`, so there is no `as`. *Explained in:* [Types and values](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-83085]: **POS-83085.** `Decimal` on MySQL must have the precision 65 and the scale 30 wherever the team doesn't write them, so without arguments it is a `decimal(65,30)`. *Scope:* MySQL and MariaDB, also with `as: string`, because their own `decimal` without arguments has no digits after the point. Each of the two is filled in by itself: `Decimal(precision: 40)` is a `decimal(40,30)`, and `Decimal(precision: 10)` is refused.
[^POS-21304]: **POS-21304.** A decimal on MongoDB can have 34 significant digits: most longer values are refused, and a few are rounded without an error. *Scope:* Values that the application writes to a `Decimal` field on MongoDB. Zeros at the end of a whole number don't count.
[^POS-175556]: **POS-175556.** On SQLite and MongoDB, `Decimal` takes no `precision` and no `scale`, `String` no `length` and no `storage: varchar`, and `DateTime` no `precision` and no `storage: timestamp`. *Scope:* SQLite and MongoDB. These arguments are an error there. For a `DateTime`, `as: string` and `as: temporal` don't bring more than three digits after the second either (POS-83581).
[^POS-55407]: **POS-55407.** `String` on MySQL must be a `varchar(191)`. *Scope:* MySQL and MariaDB, without arguments, because MySQL can't index a `text` column as a whole.
[^POS-616453]: **POS-616453.** A field with `String(storage: text)` can't be an `@id` on MySQL and MariaDB, nor `@unique` on MySQL. *Scope:* MySQL and MariaDB, because MySQL can't index a `text` column as a whole. It holds up to 65,535 bytes. A longer text that has to be indexed gets a `length` instead.
[^POS-94266]: **POS-94266.** A query on a SQL database must not check whether a value belongs to an enum. *Scope:* Every SQL database. Only the database can enforce the enum. Nothing does so on SQLite, for an enum of integers on MySQL and MariaDB, and for an `enum` on PostgreSQL in a table that Prisma ORM doesn't manage in full. The ORM client for MongoDB checks each value before it writes it. *Explained in:* [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum), [Enums, lists and structured data: Enums, lists and structured data](enums-and-structured-data.md#enums-lists-and-structured-data), [Enums, lists and structured data: Most databases enforce the values of an enum](enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)
[^POS-17520]: **POS-17520.** The contract must state what enforces an enum, if something does. *Scope:* Every enum. On PostgreSQL, this is a native enum type, or a check constraint in the tables that Prisma ORM manages in full. On MySQL and MariaDB, it is a column of the type `enum(…)`, which an enum with text as its values gets, and which the database enforces only in strict SQL mode, its default. On MongoDB, it is the validator, in the collections that Prisma ORM manages, but not with the schema of a Prisma 6 project. In all other cases, nothing in the database enforces the enum, for example on SQLite and for an enum of integers on MySQL and MariaDB. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum)
[^POS-98653]: **POS-98653.** The ORM client for MongoDB must check whether a value belongs to its enum before it writes it. *Scope:* Every write of the ORM client to a field with an enum on MongoDB. *Explained in:* [Enums, lists and structured data](enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)
[^POS-89680]: **POS-89680.** On MongoDB, the validator of a collection must contain the values of an enum. *Scope:* Collections that Prisma ORM manages. A contract from the schema of a Prisma 6 project has no validators. *Explained in:* [Enums, lists and structured data: Enums, lists and structured data](enums-and-structured-data.md#enums-lists-and-structured-data), [Enums, lists and structured data: Most databases enforce the values of an enum](enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)
[^POS-368538]: **POS-368538.** On SQLite, `Json`, `DateTime`, `Date`, `Time` and `Duration` must be stored as text. *Scope:* SQLite, which has no column types for them. A `DateTime` is stored in UTC, and a `Duration` as the application has written it (POS-54770).
[^POS-826681]: **POS-826681.** On MySQL and MariaDB, a `Json` field can't be compared or sorted. *Scope:* MySQL and MariaDB.
[^POS-15510]: **POS-15510.** `Json` on MongoDB must refuse everything that isn't a JSON value, also deep inside the value, and `Bson` must take everything that MongoDB can store. *Scope:* MongoDB, wherever the codec of the field converts the value: when the ORM client writes it, and when it is read by the type of the field. The error names the path inside the field. Values that are written directly into the query builder or a raw command are sent as they are. For data that contains dates or ids of MongoDB, the field has the type `Bson`.
[^POS-948741]: **POS-948741.** On SQLite, MySQL and MariaDB, the database doesn't check the fields of a value object. *Scope:* Every value object on these databases. On PostgreSQL, a check constraint does so (POS-43202), and on MongoDB a validator (POS-28549).
[^POS-28549]: **POS-28549.** Prisma ORM must derive a validator from the contract for each collection that it manages, and migrations must keep it up to date. *Scope:* Collections on MongoDB whose control policy is `managed`, so that programs without Prisma ORM are checked, too. A contract that is read from a Prisma 6 schema gets none. If a field of a collection that gets one has a stored name by which Extended JSON marks a BSON value, such as `$date`, `migration plan`, `db init` and `db update` stop with an error when they would have to write the validator (POS-11782). *Explained in:* [MongoDB](../databases/mongodb.md#mongodb-validates-documents-with-a-validator-derived-from-the-contract), [Enums, lists and structured data](enums-and-structured-data.md#enums-lists-and-structured-data)
[^POS-11015]: **POS-11015.** A moment or a time of day that the application writes with more digits than the column stores must be cut, and not rounded. *Scope:* MySQL and MariaDB, up to a microsecond. Digits below that are refused, and so is a default with too many digits. A parameter in raw SQL whose codec is given without a precision is sent whole, so the server can round it when it stores it.
[^POS-373578]: **POS-373578.** On MySQL and MariaDB, `DateTime(storage: timestamp)` takes only moments from 1970 to January 2038, and others must be refused when they are written. *Scope:* MySQL and MariaDB.
[^POS-38212]: **POS-38212.** On MongoDB, a calendar date must be stored as a BSON date at midnight in UTC, and reading one at another time must fail with an error that names the field. *Scope:* The type `Date` on MongoDB. In a Prisma 6 schema, `DateTime @db.Date` is a moment, and stays one.
[^POS-574757]: **POS-574757.** A `Time` must have three digits after the second on SQLite and MongoDB, and six on MySQL and MariaDB. *Scope:* SQLite and MongoDB, which store it as text, and MySQL and MariaDB, which cut further digits (POS-11015).
[^POS-54770]: **POS-54770.** On a database without a type for durations, a `Duration` must be stored as the text in ISO 8601 that the application has written, and be read only as text. *Scope:* SQLite, MySQL, MariaDB and MongoDB. The text isn't brought into another form, so an application that filters by durations has to write them in one form.
[^POS-60178]: **POS-60178.** On a database without a type for durations, two texts for the same duration, such as `PT60M` and `PT1H`, aren't equal. *Scope:* SQLite, MySQL, MariaDB and MongoDB, which store the text. PostgreSQL compares durations by their length.
[^POS-67151]: **POS-67151.** Prisma ORM must refuse `@default` on MongoDB, and the message must name a value that the ORM client generates, such as `@onCreate(now())`. *Scope:* Every contract source for Prisma 8 on MongoDB, because the database fills in no default values. In the schema of a Prisma 6 project, `@default(now())` is read as a time that the ORM client generates on creation, `@default(auto())` on an ObjectId id is accepted and left out, because MongoDB fills in such an id, and other defaults are refused. *Explained in:* [MongoDB](../databases/mongodb.md#mongodb-enforces-no-references-and-fills-in-no-default-values), [Generated values](generated-values.md#prisma-orm-generates-values-in-the-same-way-for-every-database)

A sum on MySQL and MariaDB over a decimal field can be too small, without an error, if it needs more than 65 digits and the query groups rows. This is possible for a `Decimal` without arguments.[^POS-20725]

[^POS-20725]: **POS-20725.** A `sum` over a decimal field on MySQL can be too small without an error if it needs more than 65 digits and the query groups rows. *Scope:* MySQL and MariaDB, for columns of more than 43 digits, such as a `Decimal` without arguments. Rows are grouped by `groupBy`, and on MariaDB also by an `include` over several parents. A total without grouping is always exact.
