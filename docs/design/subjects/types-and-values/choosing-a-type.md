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

For some types, the explicit name already says what kind of value the field has. `Uuid`, `Inet` and `Money` are examples. They have no convenience type.[^POS-21661]

`BigInt` is a type of its own beside `Int`, and not an `Int` with another storage.[^POS-83166] Whoever writes an application thinks of an id that may become very large as something else than an ordinary number. The usual value for it is another one, too.

## A convenience type means the same on every database, but may be stored and handled differently

`Date` is a calendar date on every database. PostgreSQL and MySQL have a column type for it, SQLite stores it as text, and MongoDB as a date at midnight in UTC. Each database has values of its own for the arguments `storage` and `as`.[^POS-98766]

For dates and times, the kind of value without arguments is the same everywhere: `DateTime` gives a JavaScript `Date`, and the others give text.[^POS-69131][^POS-40743] `Decimal` is an exception: it gives a `BigNumber`, but on SQLite, which has no column type for decimals, it is stored and read as text, and has no `as`.[^POS-69697]

The same name can still behave differently where the databases differ ([ADR 315](../../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md), [ADR 322](../../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)):

- **Durations.** PostgreSQL compares two durations by their length.[^POS-60178] A database without a type for them stores the text, and there `PT60M` and `PT1H` aren't equal.
- **`String` on MySQL** is a `varchar(191)`, because MySQL can't index a `text` column as a whole.[^POS-55407]
- **`Decimal` on MySQL** without arguments is a `decimal(65,30)`.[^POS-83085] MySQL's own `decimal` without arguments has no digits after the point.
- **A moment on MySQL** that the application writes with more digits than the column stores is cut.[^POS-11015] MySQL itself would round it, possibly into the next second or day. Digits below a microsecond are refused, because no column of MySQL stores them, and a default with too many digits is refused as well.[^POS-11015]
- **A sum on MySQL** over a decimal field can be too small if it needs more than 65 digits, because the server may cut it to the largest value of its type without an error.[^POS-20725] This is possible for a `Decimal` without arguments.
- **A decimal on MongoDB** can have 34 digits. The library that writes it refuses most longer values, but rounds a few without an error.[^POS-21304]
- **`Json` on MongoDB** is any JSON value, and refuses everything else, also deep inside the value.[^POS-15510] `Bson` takes everything that MongoDB can store, such as an `ObjectId` inside a document.

## An explicit type is named after the column type, and a suffix says which value the application gets

`timestamptz` can be read as a JavaScript `Date`, as `Temporal` or as text. So there are `TimestamptzJsDate`, `TimestamptzTemporal` and `TimestamptzString`. All of them have a suffix, because one without a suffix would look like the obvious choice.[^POS-66635] A column type that is read in only one way needs none, as with `Int4` or `Uuid`. If a database has no column type for something, the explicit type is named after what the text means, as with `DateString` on SQLite.[^POS-38722]

An explicit type and a convenience type never have the same name.[^POS-56250] If the rule would lead to this, the explicit type gets the second name that the database has for the type, such as `Int4` on MySQL, or a suffix. Where neither gives a meaningful name, an exception is recorded: `PlainJson` on every database, `BsonString` on MongoDB and `IntegerBoolean` on SQLite. There are two more exceptions. On MongoDB, `Decimal128` gives text and has no suffix, although `Decimal128BigNumber` reads the same type. On MySQL, the types for `decimal` have the names that PostgreSQL's have, `NumericBigNumber` and `NumericString`, so that one column type has one name on all SQL databases.

This rule is the same on all databases, but the names of explicit types can differ.[^POS-92786] A common name for types that differ would only hide the difference ([ADR 257](../../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).

## Prisma ORM can rename a type, but never the id of its codec

A type in the source can get a better name. The old one remains until the next major version, and is marked as deprecated.[^POS-62188] It gives the same contract, and `contract emit` warns and names the new one.

The id of a *codec*, the part that converts the values, is another matter. An id such as `pg/int8@1` stands in every contract, enters its hash, and so stands behind the signatures of databases and in migrations. A new id would change all of them without a change to any table. So it stays, even if it no longer matches the name of the type: `Int8BigInt` has the codec `pg/int8@1` ([ADR 257](../../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).[^POS-64041]

## `contract infer` writes convenience types wherever one fits

It writes `DateTime` for a `timestamptz(3)` column, and `Json(storage: jsonb)` for a `jsonb` column.[^POS-70939] It adds only the arguments that differ from the defaults.[^POS-70939] So the result looks like a schema that somebody has written. Enums and value objects are an exception: it writes the check constraints of both as `@@check`, and doesn't make an `enum` or a value object of them.[^POS-83162] If no convenience type fits, it writes the explicit type.[^POS-70939] If a default in the database can't be read with the usual type, such as `infinity` in a `timestamptz` column, it takes another of the choices that can read it.[^POS-52744] It looks only at the default, and not at the rows ([ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).

## On PostgreSQL, `Json` is a `json` column, and `Json(storage: jsonb)` can be indexed

A `json` column of PostgreSQL stores the text of the document as it is. A `jsonb` column stores a form of its own: spaces and the order of the keys are lost, and of two equal keys only the last remains. For that, PostgreSQL can compare the document, index it and require it to be unique. `jsonb` would suit most applications better. `Json` still means `json`, for two reasons: it is the exact name of that type, and models that already use `Json` keep their column ([ADR 316](../../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).[^POS-20206]

A document can also be `null` in JSON. This is a value, and isn't the same as `NULL` in SQL, which means that the column has no value ([ADR 168](../../../architecture%20docs/adrs/ADR%20168%20-%20Postgres%20JSON%20and%20JSONB%20typed%20columns.md)).[^POS-13569]

## The application imports `BigNumber` from its facade

`BigNumber` is a class of the library `bignumber.js`. The package of Prisma ORM for the database exports it, for PostgreSQL `@prisma/orm-postgres/runtime`, and a `Decimal` field takes only values of this class.[^POS-75383] The version of the library is fixed exactly, because the class is part of the application's types and because the codec relies on what it does ([ADR 322](../../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).[^POS-32791]

Whoever works with it should know this:

- `plus`, `minus` and `times` are exact. `div` rounds to 20 digits after the point, unless the application sets another number.
- Two values are compared with methods such as `eq` and `lt`, and not with `===` and `<`.
- It keeps no trailing zeros: `1.50` becomes `1.5`. With `as: string`, the application gets the text as the database has it.
- `toFixed()` prints all digits. `toString()` and `JSON.stringify` use an exponent for very long numbers.
- `toNumber()` rounds, and Prisma ORM never calls it.[^POS-96143]

If the application writes a value with more digits after the point than the column has, PostgreSQL rounds it.[^POS-27410]

## An application that uses `Temporal` may need a polyfill

The codecs for `Temporal` look for the global one when they read a value. So does `now()` when it generates a value for such a field. If there is none, this fails with an error that says so.[^POS-21259] The commands of Prisma ORM bring a substitute, but only for their own process.[^POS-41908] A development server that loads code of the commands into the application can hide the gap: there, everything works, and in production it fails. To write a value that the application gives, no global `Temporal` is needed, and the value can come from any implementation ([ADR 314](../../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets'%20type%20implementations%20lives%20in%20one%20package.md)).[^POS-21259]
