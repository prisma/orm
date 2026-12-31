---
type: Subject Page
title: "Choosing a type"
description: "Which type you give a field: for an amount, a large number, a moment, a calendar date, a text, a few fixed values, JSON, or a column type that Prisma ORM doesn't know. For each, what your code gets, what can be lost, and what another choice costs. For example: `Json` is a `json` column on PostgreSQL, and one that can be indexed is written `Json(storage: jsonb)`. Why a field has a type for the application and one for the database is explained on Types and values."
x-belongs-to: /design/subjects/types-and-values.md
---

# Choosing a type

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

You choose the type of a field by what its value is for your application: a number, an amount, a moment, a text. For each kind, there is a type to begin with, such as `Decimal` or `DateTime`. It works on every JavaScript platform, without anything to install, and decides what your code gets and how the database stores the value.

If this doesn't suit a field, two arguments change it: `as` says what your code gets, and `storage` what the database stores. `views BigInt(as: number)`, for example, is a large integer that your code gets as a `number`, and `code String(storage: varchar, length: 12)` a text of at most 12 characters. A combination that doesn't exist is refused where you write it.

This page is about PostgreSQL. What differs on other databases is in the [last section](#only-postgresql-has-jsonb-and-money-and-sqlite-stores-a-decimal-as-text), and all types of all databases are in the reference [Scalar types](../../../reference/scalar-types.md).

## You begin with a name such as `Decimal` or `DateTime`, and add arguments only for a reason

You begin with a type by its name alone, and only for a document do we recommend one with an argument, `Json(storage: jsonb)`. The last column says for which reason you usually take something else:

| The value is | Type | Your code gets | Column | You take something else if |
| --- | --- | --- | --- | --- |
| an ordinary integer | `Int` | `number` | `int4` | it may pass two billion: `BigInt` |
| a large integer | `BigInt` | JavaScript's `bigint` | `int8` | your code needs a `number`, and no value passes 2^53 − 1: `as: number`. It may pass 64 bits: `storage: numeric` |
| a decimal number | `Decimal` | `BigNumber` | `numeric` | you only print it: `as: string` |
| a measured number | `Float` | `number` | `float8` | every digit counts: `Decimal` |
| a text | `String` | `string` | `text` | the database is to limit its length: `storage: varchar, length: 12` |
| yes or no | `Boolean` | `boolean` | `bool` | |
| bytes | `Bytes` | `Uint8Array` | `bytea` | |
| a document whose fields you don't know | `Json(storage: jsonb)` | a JSON value | `jsonb` | the text has to stay as it was written: `Json` alone |
| a moment | `DateTime` | JavaScript's `Date` | `timestamptz(3)` | you need more digits than milliseconds: `as: temporal` or `as: string` |
| a calendar date | `Date` | text, such as `"2027-03-14"` | `date` | you calculate with it: `as: temporal` |
| a time of day | `Time` | text | `time` | the same |
| a duration | `Duration` | text, such as `"PT1H30M"` | `interval` | you need its parts: `as: parts` |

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

Names such as `Decimal` and `DateTime` are *[convenience types](../../glossary.md#convenience-type)*. Each stands for exactly one *[explicit type](../../glossary.md#explicit-type)*, which leaves nothing open, such as `TimestamptzJsDate(3)` for `DateTime`. You can also write an explicit type directly ([how they are named](adding-a-type.md#an-explicit-type-is-named-after-its-column-type-and-also-after-the-kind-of-value-if-there-are-several)). Some have no convenience type, because their name already says what the value is: `Uuid`, `Inet` for an internet address, and `Money`. Your code gets all three as text. The table leaves out a few choices for smaller or older columns: `Int(storage: int2)`, `Float(storage: float4)`, `String(storage: char)` and `Time(storage: timetz)`.

Arguments such as `precision`, `scale` and `length` go to the explicit type, and are written with their names. One that it doesn't take is an error.

## `Decimal` is read with every digit, and `Money` depends on a setting of the database

Your code gets a `Decimal` as a `BigNumber`, an object that has every digit of the value in the database. The column of `price Decimal(precision: 10, scale: 2)` has two digits after the point. If you write a value with more, the database rounds it, and you get no error. `Decimal` without arguments has no such limit on PostgreSQL, so nothing is rounded to cents there. What the other databases do is in the [last section](#only-postgresql-has-jsonb-and-money-and-sqlite-stores-a-decimal-as-text).

`BigNumber` is a class of the library `bignumber.js`. You import it from the package for your database, as in `import { BigNumber } from '@prisma/orm-postgres/runtime'`, on MongoDB from `@prisma/orm-mongo/bson`, and a `Decimal` field takes only values of this class. This is what you need to know of it:

- `plus`, `minus` and `times` are exact. `div` rounds to 20 digits after the point, unless you set another number.
- You compare two values with `eq` or `lt`, and not with `===` or `<`.
- It keeps no zeros at the end: `1.50` becomes `1.5`. With `as: string`, you get the text as the database has it.
- `toFixed()` prints all digits. `toString()` and `JSON.stringify` write very large and very small numbers with an exponent, such as `1e+21`.
- `toNumber()` rounds.

A `Float` isn't exact, in the database already. So it suits measured values, and no amounts.

**`Money` is PostgreSQL's own type for amounts, and needs a check before you use it.** Your code gets text with two digits after the point, such as `-1234.56`, so you can't calculate with it. PostgreSQL prints such amounts as its setting `lc_monetary` says, and Prisma ORM can read them only in the form `$1,234.56`:

- **If the setting prints another form,** such as `1.234,56 €`, each read fails, and the error says what to set.
- **If its currency doesn't have two digits after the point,** such as the Japanese yen, amounts can be stored wrongly when they are written. If you correct the setting afterwards, these rows are read as other amounts than you have written, without an error.

So the setting has to be right before the first write. The values `C`, `POSIX` and `en_US` are right. You can set it for the role with which your application logs in: `ALTER ROLE … SET lc_monetary = 'C'`. Prisma ORM doesn't set it, because some connection poolers refuse a connection that asks for it ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).

## `BigInt` is for integers that may pass two billion

For an id or a counter that may pass 2.1 billion, where the 32 bits of an `Int` end, you write `BigInt`. Your code gets JavaScript's `bigint`. This has one cost that you meet early: `JSON.stringify` refuses a `bigint`.

If your code needs a `number`, you write `views BigInt(as: number)`. This works up to 2^53 − 1. A larger value is an error, when it is read and when it is written, and is never rounded.

For integers of any size, there is `BigInt(storage: numeric)`, which your code also gets as a `bigint`.

## `DateTime` is for a moment, and `Date` for a day in the calendar

`DateTime` is a moment, such as the time of a payment, which is the same everywhere in the world. Your code gets a JavaScript `Date`.

**A JavaScript `Date` has only milliseconds.** If a column stores more digits after the second, as with `DateTime(precision: 6)` or in a column that you already have, the others are dropped when your code reads the value, without an error. If you write this value back, they are gone in the database, too.

A day in the calendar isn't a moment. As a JavaScript `Date`, a day of delivery could become the day before, depending on the time zone. So `deliverOn Date?` gives you text, such as `"2027-03-14"`, and a JavaScript `Date` isn't offered for it. `Time` and `Duration` are text, too, because not every JavaScript platform has types for them.

**With `as: string` or `as: temporal`, a `DateTime` gets another column.** The column of a `DateTime` has three digits after the second, and with these two choices six. If you change an existing field and want to keep its column, you add `precision: 3`.

`as: temporal` gives you values of `Temporal`, newer JavaScript types for dates and times. Your platform needs a global `Temporal` to read such values, and to generate them with `now()`. Where it is missing, you load a polyfill, or this fails. Test this in production mode. A development server may load code of Prisma ORM's commands, which bring a polyfill of their own, and then hides that yours is missing.

`storage: timestamp` is for columns that you already have, such as those that Prisma 7 has created for `DateTime`. Such a column has no time zone, and Prisma ORM reads and writes it as UTC.

## `String` has no maximum length on PostgreSQL

If the database is to refuse longer texts, you write `code String(storage: varchar, length: 12)`. `String(length: 12)` alone is refused, because a `text` column has no length.

For an id, there are types of their own. For a UUID, `Uuid` takes less space than text, and the database refuses what isn't one. For the other kinds of ids that the client can generate, there are types such as `Ulid` ([Generated values](generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)).

## A field with a few fixed values is an `enum`

If a field has only a few values, such as the status of an order, you declare them as an `enum`, and take its name as the type, as `OrderStatus` in the model above. TypeScript then knows the values, and on PostgreSQL the database refuses all others, in the tables that Prisma ORM manages. If another value is in the column all the same, for example in a table that Prisma ORM doesn't manage, a query returns it as it is, although the TypeScript type doesn't show it. The column has an ordinary type, here `text`. You can add or remove a value later with an ordinary change to the table ([Enums, lists and structured data](enums-and-structured-data.md)).

## JSON that you index or compare needs `Json(storage: jsonb)`

PostgreSQL has two column types for JSON, and only one of them can be indexed:

- **`Json(storage: jsonb)`** can be compared, indexed and made unique. Spaces and the order of the keys are lost, and of two equal keys, only the last remains. It suits most applications better.
- **`Json`** is a `json` column. It keeps the text as it was written, and can't be compared, indexed or made unique.

`Json` alone still means `json`, because `json` is the exact name of that type in PostgreSQL, and because existing models with `Json` would otherwise get another column ([ADR 316](../../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)). In a Prisma 7 schema, `Json` was a `jsonb` column, so it becomes `Json(storage: jsonb)`. Only `Json @db.Json` was a `json` column, and becomes `Json`.

JSON is for data whose fields you don't know, such as the answer of a payment provider. If you know the fields, as with an address, you describe the data as a *[value object](../../glossary.md#value-object)*, and TypeScript knows them ([Enums, lists and structured data](enums-and-structured-data.md#on-postgresql-a-value-object-is-a-jsonb-column-with-a-check-constraint)).

A document can also be `null` in JSON. In the column, this isn't the same as no value, but your code may get `null` for both.

## `Raw` is for a column type that neither the target nor an extension knows

First look whether an [extension](../extensions.md) has the type. If the column only has to exist, you write `Raw` with the name that the database gives the type, on SQL databases only:

```prisma
area Raw(sql`circle`)?
```

Prisma ORM creates and verifies the column. It doesn't interpret its values: your code gets them as the database gives them, with the type `unknown`, and the ORM client can't filter or sort by them. Raw SQL can. If you want more, [write an extension that adds the type](adding-a-type.md).

You have to write the name in full, as the database prints it: `integer`, for example, and not the short form `int4` that the table above has. If the name is wrong, `contract emit` doesn't notice it. The migration then fails, and `db verify` names the right one.

`Raw` exists so that a project with such a column can use Prisma ORM at all ([ADR 273](../../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).

## If you change a type later, check whether the column changes, too

`migration plan` keeps your data, or asks you before some of it could be lost. What it does depends on the change:

| You change | What happens |
| --- | --- |
| only `as`, as from `Decimal` to `Decimal(as: string)`, but not of a `DateTime` | The column stays. The migration has no operations, because only the contract has changed |
| `as` of a `DateTime` from the default to `string` or `temporal` | The column gets six digits after the second, unless you add `precision: 3`. All values stay, and you aren't asked |
| `as` of a `DateTime` back to the default | The column gets three digits again, unless you add `precision: 6`. You are asked, because digits could be lost |
| to a type that keeps every value, such as `Int` to `BigInt`, `Float(storage: float4)` to `Float`, or a number to `String` | The migration changes the column, and all values stay. You aren't asked |
| to any other type or `storage`, such as `Json` to `Json(storage: jsonb)`, `Float` to `Decimal`, or `String` to `Int` | You are asked, because values could be lost. This is so even for some changes that lose nothing, such as `Int` to `Decimal` |
| to a smaller `length`, `precision` or `scale` | You are asked, because values could be cut or rounded |

If you are asked, you have two answers. Say that `code` becomes an `Int`:

- **With `--convert Order.code`,** you write yourself how the values are converted, in the file of the migration.
- **With `--delete Order.code`,** you accept a loss. The values aren't deleted: the database converts them itself. It cuts a text that is too long for the new `length`, and rounds a number that has too many digits after the point. If it can't convert a value, such as `abc` to an integer, the migration fails ([Planning a migration](../migrations/planning.md)).

On MySQL and MariaDB, `migration plan` refuses to change the type of a column. You write such a migration by hand, beginning with `migration new`.

## Only PostgreSQL has `jsonb` and `Money`, and SQLite stores a `Decimal` as text

A convenience type means the same everywhere, and for dates and times, your code also gets the same kind of value. But each database has its own column types, and its own values for `storage` and `as` ([ADR 315](../../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md), [ADR 322](../../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).

**Only PostgreSQL has these choices:** `Json(storage: jsonb)`, `BigInt(storage: numeric)`, `Money`, `Inet`, `Duration(as: parts)`, and the smaller or older column types `int2`, `float4`, `char` and `timetz` as `storage`.

For the other choices on this page, this is what differs. What isn't in the table is written as on PostgreSQL:

| Choice | SQLite | MySQL and MariaDB | MongoDB |
| --- | --- | --- | --- |
| `Uuid` with `@onCreate(uuid(7))` | there is no `Uuid`. `sql.UuidString` stores the id as text | the same as on SQLite | `Uuid` exists, but the client can't generate one. The usual id is an `ObjectId`, which the database fills in |
| other generated ids, such as `Ulid` | `sql.Ulid` | `sql.Ulid` | don't exist |
| `Int` | 64 bits in the database, but your code gets at most 2^53 − 1 | the same as on PostgreSQL | the same as on PostgreSQL |
| `Decimal` | stored as text with all its digits. Your code gets a `string`, so there is no `as`. You can filter only by equal text, and can't sort or add up | `decimal(65,30)` without arguments | up to 34 significant digits. Most longer values are refused, and a few are rounded without an error |
| `precision` and `scale` of a `Decimal` | don't exist | write both, because `Decimal(precision: 10)` is refused. Too many digits after the point are rounded, as on PostgreSQL, but more than 30 are refused | don't exist |
| `String` | no `length`, and no `storage: varchar` | `varchar(191)`, because MySQL can't index a `text` column as a whole. For longer texts, write a `length`, or `String(storage: text)` for up to 65,535 bytes, which can't be an `@id`, nor `@unique` on MySQL | no `length`, and no `storage: varchar` |
| `enum` | nothing refuses other values | the database refuses other values if the enum consists of texts, in strict mode, which is the default. For an enum of integers, nothing does | the ORM client refuses other values, and in the collections that Prisma ORM manages, a validator does, too |
| `Json` | stored as text | can't be compared or sorted | takes only JSON values. `Bson` takes everything that MongoDB can store, such as an `ObjectId` |
| a value object | the database doesn't check its fields | the same as on SQLite | a document inside the document. In the collections that Prisma ORM manages, a validator checks it |
| `DateTime` | stored as text in UTC, always with three digits after the second. There is no `precision` and no `storage: timestamp`, and `as: string` and `as: temporal` bring no more digits | three or six digits, as on PostgreSQL. More digits than the column has are cut, and not rounded into the next second. Digits below a microsecond are refused. `storage: timestamp` takes only moments from 1970 to January 2038, and others are refused when they are written | always three digits after the second, with the same limits as on SQLite |
| `Date` | stored as text | the same as on PostgreSQL | a date at midnight in UTC |
| `Time` | stored as text, always with three digits after the second | six digits after the second. More are cut, as for a `DateTime` | stored as text, always with three digits after the second |
| `Duration` | stored as text. `PT60M` and `PT1H` aren't equal, as they are on PostgreSQL | the same as on SQLite | the same as on SQLite |
| `Raw` | the same as on PostgreSQL | `include` can't load such a column | doesn't exist |
| `@default` | the same as on PostgreSQL | the same as on PostgreSQL | is refused, because the database fills in no default values |

A sum on MySQL and MariaDB over a decimal field can be too small, without an error, if it needs more than 65 digits and the query groups rows. This is possible for a `Decimal` without arguments.
