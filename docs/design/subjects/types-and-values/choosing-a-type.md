---
type: Subject Page
title: "Choosing a type"
description: "What each convenience type stands for on PostgreSQL, what is the same on other databases and what isn't, which types tools write, how explicit types are named, and what to know about BigNumber, JSON and Temporal. For example: Json is a json column on PostgreSQL, and a jsonb column only with storage: jsonb. Why a field has two kinds of type is on \"Types and values\"."
x-presents: [POS-20206]
x-belongs-to: /design/subjects/types-and-values.md
---

# Choosing a type

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

A *convenience type*, such as `DateTime`, says what kind of value a field has for the application. It stands for an *explicit type*, such as `TimestamptzJsDate(3)`, which fixes how the value is stored and as what the application reads it. This page shows which explicit type each one stands for, and the rules by which types are named. The list of all types on all databases is in the reference [Scalar types](../../../reference/scalar-types.md).

## On PostgreSQL, each convenience type stands for an explicit type

| Convenience type | Explicit type | Column | Value in the application | Other choices |
| --- | --- | --- | --- | --- |
| `Int` | `Int4` | `int4` | `number` | `storage: int2` |
| `BigInt` | `Int8BigInt` | `int8` | JavaScript's `bigint` | `as: number`, or `storage: numeric` for integers of any size |
| `Float` | `Float8` | `float8` | `number` | `storage: float4` |
| `Decimal` | `NumericBigNumber` | `numeric` | `BigNumber` | `as: string` |
| `String` | `Text` | `text` | `string` | `storage: varchar` or `char` |
| `Boolean` | `Bool` | `bool` | `boolean` | |
| `Bytes` | `Bytea` | `bytea` | `Uint8Array` | |
| `Json` | `PlainJson` | `json` | a JSON value | `storage: jsonb` |
| `DateTime` | `TimestamptzJsDate(3)` | `timestamptz(3)` | JavaScript's `Date` | `as: temporal` or `string`, both without the `(3)`, or `storage: timestamp` |
| `Date` | `DateString` | `date` | text, such as `"2027-03-14"` | `as: temporal` |
| `Time` | `TimeString` | `time` | text | `as: temporal`, `storage: timetz` |
| `Duration` | `IntervalString` | `interval` | text, such as `"PT1H30M"` | `as: parts`, which gives months, days and microseconds |

Further arguments, such as `precision`, `scale` and `length`, are passed on to the explicit type.[^POS-50811] If it doesn't take one, this is an error: `String(length: 12)` is refused, because a `text` column has no length, and the team writes `String(storage: varchar, length: 12)`. Not every combination exists either. `BigInt(storage: numeric, as: number)` is refused, and so is `Time(as: temporal, storage: timetz)`, because the `Temporal` type for a time of day has no place for the offset that the column stores ([ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md), [ADR 316](../../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).

[^POS-50811]: **POS-50811.** Arguments of a convenience type other than `storage` and `as` must be passed on to the explicit type, and one that this type doesn't take must be an error. *Applies to:* Every convenience type, such as `precision`, `scale` and `length`.

For some types, the explicit name already says what kind of value the field has. `Uuid`, `Inet` and `Money` are examples. They have no convenience type.[^POS-21661]

[^POS-21661]: **POS-21661.** A type whose explicit name already says what kind of value it has should have no convenience type. *Applies to:* For example `Uuid`, `Inet` and `Money` on PostgreSQL.

`BigInt` is a type of its own beside `Int`, and not an `Int` with another storage.[^POS-83166] Whoever writes an application thinks of an id that may become very large as something else than an ordinary number. The usual value for it is another one, too.

[^POS-83166]: **POS-83166.** `BigInt` must be a convenience type of its own beside `Int`, and not an `Int` with another storage. *Applies to:* Every database.

## A convenience type means the same on every database, but may be stored and handled differently

`Date` is a calendar date on every database. PostgreSQL and MySQL have a column type for it, SQLite stores it as text, and MongoDB as a date at midnight in UTC.[^POS-38212] Each database has values of its own for the arguments `storage` and `as`.[^POS-98766]

[^POS-38212]: **POS-38212.** On MongoDB, a calendar date must be stored as a BSON date at midnight in UTC, and reading one at another time must fail with an error that names the field. *Applies to:* The type `Date` on MongoDB. In a Prisma 6 schema, `DateTime @db.Date` is a moment, and stays one.
[^POS-98766]: **POS-98766.** A convenience type must be usable by its name alone, and take the argument `storage` for another column type, and `as` for another kind of value in the application if at least one database offers several. *Applies to:* Every convenience type. `storage` is there even if a database has only one column type for it. `Int`, `Float`, `String`, `Boolean`, `Bytes` and `Json` have no `as`. The two arguments are the same on every database, except that `Decimal` on SQLite has no `as`. Their values are each database's own. *Why:* [Types and values](../types-and-values.md#a-convenience-type-such-as-datetime-names-the-kind-of-value-and-not-the-column-type)

For dates and times, the kind of value without arguments is the same everywhere: `DateTime` gives a JavaScript `Date`, and the others give text.[^POS-69131][^POS-40743] `Decimal` is an exception: it gives a `BigNumber`, but on SQLite, which has no column type for decimals, it is stored and read as text, and has no `as`.[^POS-69697]

[^POS-69131]: **POS-69131.** A field of the type `DateTime` must be read as a JavaScript `Date`. *Applies to:* Every database, unless the team writes `as: temporal` or `as: string`. *Why:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-40743]: **POS-40743.** Fields of the types `Date`, `Time` and `Duration` must be read as text in ISO 8601. *Applies to:* Every database, unless the team chooses another value with `as`. *Why:* [Types and values](../types-and-values.md), [Types and values: `DateTime` is read as a JavaScript `Date`, and calendar dates as text](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-69697]: **POS-69697.** A field of the type `Decimal` must be read as a `BigNumber`. *Applies to:* Every database except SQLite, where it is text, unless the team writes `as: string`. *Why:* [Types and values](../types-and-values.md), [Types and values: Prisma ORM reads a `BigInt` or a `Decimal` with all its digits, or reports an error](../types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)

The same name can still behave differently where the databases differ. What is said of MySQL here also holds for MariaDB ([ADR 315](../../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md), [ADR 322](../../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)):

- **Durations.** PostgreSQL compares two durations by their length. A database without a type for them stores the text, and there `PT60M` and `PT1H` aren't equal.[^POS-54770][^POS-60178]
- **`String` on MySQL** without arguments is a `varchar(191)`, because MySQL can't index a `text` column as a whole.[^POS-55407]
- **`Decimal` on MySQL** without arguments is a `decimal(65,30)`.[^POS-83085] MySQL's own `decimal` without arguments has no digits after the point. The scale is 30 also if only `precision` is written, so `Decimal(precision: 10)` is refused, and the team writes both.[^POS-83085]
- **A moment or a time of day on MySQL** that the application writes with more digits than the column stores is cut.[^POS-11015] Otherwise the server could round it, possibly into the next second or day. Digits below a microsecond are refused, because no column of MySQL stores them, and a default with too many digits is refused as well. A parameter in raw SQL whose codec is given without a precision is sent whole, so the server can round it when it stores it.[^POS-11015]
- **A sum on MySQL** over a decimal field can be too small if it needs more than 65 digits and the query groups rows, because the server may cut it to the largest value of its type without an error.[^POS-20725] This is possible for a `Decimal` without arguments.
- **A decimal on MongoDB** can have 34 significant digits, not counting zeros at the end of a whole number. The library that writes it refuses most longer values, but rounds a few without an error.[^POS-21304]
- **`Json` on MongoDB** is any JSON value, and refuses everything else, also deep inside the value.[^POS-15510] `Bson` takes everything that MongoDB can store, such as an `ObjectId` inside a document.

[^POS-54770]: **POS-54770.** On a database without a type for durations, a `Duration` must be stored as the text in ISO 8601 that the application has written, and be read only as text. *Applies to:* SQLite, MySQL, MariaDB and MongoDB. The text isn't brought into another form, so an application that filters by durations has to write them in one form.
[^POS-60178]: **POS-60178.** On a database without a type for durations, two texts for the same duration, such as `PT60M` and `PT1H`, aren't equal. *Applies to:* SQLite, MySQL, MariaDB and MongoDB, which store the text. PostgreSQL compares durations by their length.
[^POS-55407]: **POS-55407.** `String` on MySQL must be a `varchar(191)`. *Applies to:* MySQL and MariaDB, without arguments, because MySQL can't index a `text` column as a whole.
[^POS-83085]: **POS-83085.** `Decimal` on MySQL must have the precision 65 and the scale 30 wherever the team doesn't write them, so without arguments it is a `decimal(65,30)`. *Applies to:* MySQL and MariaDB, also with `as: string`, because their own `decimal` without arguments has no digits after the point. Each of the two is filled in by itself: `Decimal(precision: 40)` is a `decimal(40,30)`, and `Decimal(precision: 10)` is refused.
[^POS-11015]: **POS-11015.** A moment or a time of day that the application writes with more digits than the column stores must be cut, and not rounded. *Applies to:* MySQL and MariaDB, up to a microsecond. Digits below that are refused, and so is a default with too many digits. A parameter in raw SQL whose codec is given without a precision is sent whole, so the server can round it when it stores it.
[^POS-20725]: **POS-20725.** A `sum` over a decimal field on MySQL can be too small without an error if it needs more than 65 digits and the query groups rows. *Applies to:* MySQL and MariaDB, for columns of more than 43 digits, such as a `Decimal` without arguments. Rows are grouped by `groupBy`, and on MariaDB also by an `include` over several parents. A total without grouping is always exact.
[^POS-21304]: **POS-21304.** A decimal on MongoDB can have 34 significant digits: most longer values are refused, and a few are rounded without an error. *Applies to:* Values that the application writes to a `Decimal` field on MongoDB. Zeros at the end of a whole number don't count.
[^POS-15510]: **POS-15510.** `Json` on MongoDB must refuse everything that isn't a JSON value, also deep inside the value, and `Bson` must take everything that MongoDB can store. *Applies to:* MongoDB, wherever the codec of the field converts the value: when the ORM client writes it, and when it is read by the type of the field. The error names the path inside the field. Values that are written directly into the query builder or a raw command are sent as they are. For data that contains dates or ids of MongoDB, the field has the type `Bson`.

## An explicit type is named after the column type, and a suffix says which value the application gets

`timestamptz` can be read as a JavaScript `Date`, as `Temporal` or as text. So there are `TimestamptzJsDate`, `TimestamptzTemporal` and `TimestamptzString`. All of them have a suffix, because one without a suffix would look like the obvious choice.[^POS-66635] A column type that is read in only one way needs none, as with `Int4` or `Uuid`. If a database has no column type for something, the explicit type is named after what the text means, as with `DateString` on SQLite.[^POS-38722]

[^POS-66635]: **POS-66635.** If a data type can be read as several kinds of value, the names of all its explicit types must have a suffix that says which one. *Applies to:* Every database, such as `TimestamptzJsDate` and `TimestamptzString`. What counts is the data type and not the column type: SQLite stores texts, dates and JSON documents in `text` columns, but as different data types, so `Text` needs no suffix. The recorded exception is `Decimal128` on MongoDB, which has none.
[^POS-38722]: **POS-38722.** An explicit type must be named after the column type of its database, or, if the database has none for such a value, after what the stored value means. *Applies to:* Every database, such as `Int4` on PostgreSQL and `DateString` on SQLite. If this would be the name of a convenience type, another name is used, first of all the second name that the database has for the type, such as `Int4` for `int` on MySQL. MySQL also uses its second name where this is PostgreSQL's name for the same column type, such as `Float8` for `double`, so that one column type has one name on all SQL databases. Exceptions are recorded, such as `PlainJson`, and the types for `decimal` on MySQL, which are called `NumericBigNumber` and `NumericString` as on PostgreSQL. *Why:* [Types and values](../types-and-values.md#the-contract-stores-the-data-type-of-a-field-and-the-codec-that-converts-its-values)

An explicit type and a convenience type never have the same name.[^POS-56250] If the rule would lead to this, the explicit type gets the second name that the database has for the type, such as `Int4` on MySQL, or a suffix. Where neither gives a meaningful name, an exception is recorded: `PlainJson` on every database, `BsonString` on MongoDB and `IntegerBoolean` on SQLite. There are two more exceptions. On MongoDB, `Decimal128` gives text and has no suffix, although `Decimal128BigNumber` reads the same type. On MySQL, the types for `decimal` have the names that PostgreSQL's have, `NumericBigNumber` and `NumericString`, so that one column type has one name on all SQL databases.

[^POS-56250]: **POS-56250.** An explicit type and a convenience type must never have the same name. *Applies to:* Every database. Where they would, the explicit type gets the first of these that is possible: the second name that the database has for the type, such as `Int4` on MySQL; a suffix for the value, if this gives a meaningful name, such as `DecimalString` on SQLite; or a recorded exception, such as `PlainJson`.

This rule is the same on all databases, but the names of explicit types can differ.[^POS-92786] A common name for types that differ would only hide the difference ([ADR 257](../../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).

[^POS-92786]: **POS-92786.** The names of explicit types may differ from database to database, but the rule by which they are named must be the same. *Applies to:* Every database, because a common name for types that differ would only hide the difference.

## Prisma ORM can rename a type, but never the id of its codec

A type in the source can get a better name. The old one remains until the next major version, and is marked as deprecated.[^POS-62188] It gives the same contract. In a Prisma schema, `contract emit` warns and names the new one, and in TypeScript, the editor shows the old one as deprecated.

[^POS-62188]: **POS-62188.** If Prisma ORM renames a type in the source, the old name must remain until the next major version, marked as deprecated, and give the same contract. *Applies to:* Every name of a type in a Prisma schema and in TypeScript, from release 8.0. For a Prisma schema, `contract emit` warns and names the new one. In TypeScript, the editor shows the old one as deprecated.

The id of a *codec*, the part that converts the values, is another matter. An id such as `pg/int8@1` stands in every contract, enters its hash, and so stands behind the signatures of databases and in migrations. A new id would change all of them without a change to any table. So it stays, even if it no longer matches the name of the type: `Int8BigInt` has the codec `pg/int8@1` ([ADR 257](../../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).[^POS-64041]

[^POS-64041]: **POS-64041.** Prisma ORM must not rename the id of a codec. *Applies to:* Every codec, because its id stands in every contract and enters the hash, even if it no longer matches the name of the type. If one ever has to change, both ids must be accepted for one release line, and `contract emit` writes the new one.

## `contract infer` writes convenience types wherever one fits

It writes `DateTime` for a `timestamptz(3)` column, and `Json(storage: jsonb)` for a `jsonb` column.[^POS-70939] It adds only the arguments that differ from the defaults.[^POS-70939] So the result looks like a schema that somebody has written. Enums and value objects are an exception: it writes the check constraints of both as `@@check`, and doesn't make an `enum` or a value object of them.[^POS-83162] If no convenience type fits, it writes the explicit type.[^POS-70939] If neither the target nor an extension has a type to write for a column, the command fails and names the column.[^POS-70939] If the usual type can't read a default in the database at all, such as `infinity` in a `timestamptz` column, it takes the first other choice with the same column type that can read it. If the usual type is only too coarse for the default, because the default has digits below a millisecond, the type stays, and the default is written as raw SQL with the tag `sql`.[^POS-52744] `contract infer` looks only at the default, and not at the rows ([ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).

[^POS-70939]: **POS-70939.** `contract infer` and `contract print` must write a convenience type wherever one fits, and only the arguments that differ from the defaults. *Applies to:* Every column for whose type the target or an extension of the config has a name in the source. If no convenience type fits, they write the explicit type. If `contract infer` finds columns whose type nobody knows, or for which there is no name to write, such as `tsquery`, it fails, names all such columns and writes no schema.
[^POS-83162]: **POS-83162.** `contract infer` must write the check constraint of an enum or a value object as `@@check`, and not make an `enum` or a value object of it. *Applies to:* Databases on PostgreSQL.
[^POS-52744]: **POS-52744.** If the usual type can't read the default of a column at all, `contract infer` must take the first other choice with the same column type that can. *Applies to:* Every column with a default, such as `infinity` in a `timestamptz` column, which becomes `DateTime(as: string, …)`. It looks only at the default, and not at the rows. If the usual type is only too coarse for the default, because the default has digits below a millisecond, the type stays, and the default is written with the tag `sql`.

## On PostgreSQL, `Json` is a `json` column, and `Json(storage: jsonb)` can be indexed

A `json` column of PostgreSQL stores the text of the document as it is. A `jsonb` column stores a form of its own: spaces and the order of the keys are lost, and of two equal keys only the last remains. For that, PostgreSQL can compare the document, index it and require it to be unique. `jsonb` would suit most applications better. `Json` still means `json`, for two reasons: it is the exact name of that type, and Prisma 8 schemas that already use `Json` keep their column. In a Prisma 7 schema, `Json` was a `jsonb` column, so it becomes `Json(storage: jsonb)`. Only `Json @db.Json` was a `json` column, and becomes `Json` ([ADR 316](../../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).[^POS-20206]

[^POS-20206]: **POS-20206.** `Json` without arguments must stand for a `json` column on PostgreSQL, and `Json(storage: jsonb)` for a `jsonb` column. *Applies to:* PostgreSQL, in a contract source for Prisma 8. In a Prisma 7 schema, `Json` is a `jsonb` column, so it becomes `Json(storage: jsonb)` when the team moves to a Prisma 8 schema, but `Json @db.Json` is a `json` column and becomes `Json`. A `jsonb` column would suit most applications better, because it can be compared and indexed. *Why:* [Types and values](../types-and-values.md#structured-data-is-a-value-object-if-the-team-knows-its-fields-and-otherwise-json)

A document can also be `null` in JSON. This is a value, and isn't the same as `NULL` in SQL, which means that the column has no value ([ADR 168](../../../architecture%20docs/adrs/ADR%20168%20-%20Postgres%20JSON%20and%20JSONB%20typed%20columns.md)).[^POS-13569]

[^POS-13569]: **POS-13569.** The value `null` inside a JSON column is a value, and must not be taken for `NULL` in SQL, which means that the column has no value. *Applies to:* `json` and `jsonb` columns on PostgreSQL. This is about what the column contains, and no promise that the application can tell the two apart when it reads them.

## The application imports `BigNumber` from its facade

`BigNumber` is a class of the library `bignumber.js`. The package of Prisma ORM for the database exports it, for PostgreSQL `@prisma/orm-postgres/runtime`, and a `Decimal` field takes only values of this class.[^POS-75383] The version of the library is fixed exactly, because the class is part of the application's types and because the codec relies on what it does ([ADR 322](../../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).[^POS-32791]

[^POS-75383]: **POS-75383.** The package for the database must export `BigNumber`, and a `Decimal` field must take only values of this class. *Applies to:* Every database on which `Decimal` gives a `BigNumber`. With `as: string`, the field takes text.
[^POS-32791]: **POS-32791.** The version of `bignumber.js` must be fixed exactly. *Applies to:* Every package of Prisma ORM that uses it, because the class is part of the application's types.

Whoever works with it should know this:

- `plus`, `minus` and `times` are exact. `div` rounds to 20 digits after the point, unless the application sets another number.
- Two values are compared with methods such as `eq` and `lt`, and not with `===` and `<`.
- It keeps no trailing zeros: `1.50` becomes `1.5`. With `as: string`, the application gets the text as the database has it.
- `toFixed()` prints all digits. `toString()` and `JSON.stringify` use an exponent for very large and very small numbers, such as `1e+21` and `1e-7`.
- `toNumber()` rounds, and Prisma ORM never calls it.[^POS-96143]

[^POS-96143]: **POS-96143.** Prisma ORM must never call `toNumber()` of a `BigNumber`, because it rounds. *Applies to:* Every codec for decimals.

If the application writes a value with more digits after the point than the column has, PostgreSQL rounds it.[^POS-27410]

[^POS-27410]: **POS-27410.** If the application writes a decimal with more digits after the point than the column has, the database rounds it, and Prisma ORM doesn't refuse it. *Applies to:* PostgreSQL, MySQL and MariaDB. On MySQL and MariaDB, the codec refuses a value with more than 30 digits after the point, or fewer if the column has more than 35 digits before it. A default with too many digits is refused on all of them. *Why:* [Types and values](../types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)

## An application that uses `Temporal` may need a polyfill

The codecs for `Temporal` look for the global one when they read a value. So does `now()` when it generates a value for such a field. If there is none, this fails with an error that says so.[^POS-21259] The commands of Prisma ORM bring a substitute, but only for their own process.[^POS-41908] A development server that loads code of the commands into the application can hide the gap: there, everything works, and in production it fails. To write a value that the application gives, no global `Temporal` is needed, and the value can come from any implementation ([ADR 314](../../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets'%20type%20implementations%20lives%20in%20one%20package.md)).[^POS-21259]

[^POS-21259]: **POS-21259.** If a value is to be read or generated as `Temporal` and neither a global `Temporal` nor the substitute of the commands is there, this must fail with an error that says so. *Applies to:* Applications on a platform without `Temporal`, which have to load a polyfill. A process that also loads code of the commands, such as a development server, has their substitute and doesn't fail. To write a value that the application gives, none is needed. *Why:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
[^POS-41908]: **POS-41908.** Prisma ORM must never set a global `Temporal`, and must accept values from any implementation of it. *Applies to:* Every client and every command. The code of the commands brings a substitute, which only Prisma ORM uses, and only in the process that has loaded this code. *Why:* [Types and values](../types-and-values.md#datetime-is-read-as-a-javascript-date-and-calendar-dates-as-text)
