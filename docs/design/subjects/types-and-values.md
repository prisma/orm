---
type: Subject Page
title: "Types and values"
description: "Which type a field can have, how the database stores a value, and as what the application reads it, for numbers, dates, enums, structured data and generated values. For example: a decimal is stored as a numeric column and read as a BigNumber, and a calendar date is read as text. The list of all types is in the reference \"Scalar types\". What a model or a value object is belongs to \"Data contract\"."
x-presents: [POS-69697, POS-40743]
x-belongs-to: /design/overview.md
---

# Types and values

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Each field of a model has a type, such as `Decimal` or `DateTime`. The type decides two things: how the database stores a value, and as what the application reads and writes it. PostgreSQL stores the total of an order as a `numeric`, and the application gets a `BigNumber`, an object that has every digit of it. Prisma ORM converts between the two.[^POS-23866]

A conversion is needed because a database and JavaScript don't have the same types. A JavaScript `number` can't represent every integer that fits into PostgreSQL's `bigint`, and not every JavaScript platform has a type for calendar dates. Often there is more than one sensible result: one application wants to calculate with the total, and another only prints it as text. If this were left to the *[driver](../glossary.md#driver)* and the library behind it, which connect to the database, the application would get whatever the library makes of a value.[^POS-87037] So the *[contract](../glossary.md#contract)*, the file that describes the data that the application needs, states for each field how it is stored and as what it is read ([Data contract](data-contract.md)).[^POS-19432]

The example is a shop on PostgreSQL. The team describes its data in a *Prisma schema*, from which Prisma ORM makes the contract. This is the model for the orders:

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

This page follows the `total` of 19.90 from the model to the database and back.

## A convenience type such as `DateTime` names the kind of value, and not the column type

`Int` is an integer, `Decimal` a decimal number, `DateTime` a moment in time, and `Date` a calendar date. These types, and others such as `BigInt`, `String`, `Boolean` and `Json`, are called *[convenience types](../glossary.md#convenience-type)*. Each says what kind of value a field has for the application, and not which column type the database uses for it.[^POS-55789] The name alone is enough, but two arguments change what it stands for: `storage` chooses another column type, and `as` another kind of value in the application.[^POS-98766] The defaults work on every JavaScript platform, without anything to install.[^POS-79129] A combination that Prisma ORM doesn't offer is refused where it is written ([ADR 279](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md), [ADR 316](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).[^POS-68141]

To print the totals, the team can write `Decimal(as: string, precision: 10, scale: 2)`. The application then gets the text `"19.90"`, and the column is the same. With `DateTime`, however, `as` also changes how many digits after the second are stored by default. `DateTime` is a `timestamptz(3)` column, and `DateTime(as: string)` a `timestamptz` with six digits. If the column is to stay the same, the team adds `precision: 3`.

A convenience type means the same on every database: `DateTime` is a moment in time on each.[^POS-39599] How it is stored is decided by the *[target](../glossary.md#target)*, the package that supports one database, because no column type exists in all of them.[^POS-81167] SQLite, for example, has none for a point in time and stores text ([ADR 315](../../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)).

In a contract that is written in TypeScript, the types are functions with the same names, as in `type.Decimal({ precision: 10, scale: 2 })`.[^POS-76362] More on this is on [Choosing a type](types-and-values/choosing-a-type.md).

## The contract stores the data type of a field, and the codec that converts its values

What the team writes stands for exactly one *[explicit type](../glossary.md#explicit-type)*, which leaves nothing open.[^POS-97023] It consists of a *data type* with its parameters, which says how the value is stored, and of a *[codec](../glossary.md#codec)*, which converts the value for the application.[^POS-88918] For the total, this means:

- The team writes the convenience type `Decimal(precision: 10, scale: 2)`.
- It stands for the explicit type `NumericBigNumber(10, 2)`.
- This consists of the data type `pg/numeric`, which is PostgreSQL's `numeric`, with the parameters 10 and 2, and of a codec that gives a `BigNumber`.

The contract contains the data type, its parameters and the id of the codec, and neither of the two names.[^POS-75817] This is `total` in `contract.json`, without its default:

```json
"total": {
  "codecId": "pg/numeric-bignumber@1",
  "dataType": "pg/numeric",
  "nullable": false,
  "typeParams": { "precision": 10, "scale": 2 }
}
```

So migrations, `db verify` and queries never have to deal with a convenience type ([ADR 279](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-75817] The team can also write an explicit type directly.[^POS-39405] It is named after what the database stores.[^POS-38722] If this can be read as several kinds of value, the name usually also says which one. In Prisma 7, `Int` was an integer of 32 bits on PostgreSQL and of 64 bits on SQLite, so whoever read a Prisma schema without knowing the database couldn't tell what was stored ([ADR 257](../../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)).

## The team can change how a field is read without changing what is stored

When the application reads an order, the codec makes a `BigNumber` of the text `19.90` that comes from the database. When the application writes one, the codec makes text of the `BigNumber`.

Which values there are isn't decided by the codec, but by the data type.[^POS-61227] A data type is the type of a value that Prisma ORM stores or passes to the database.[^POS-76384] Most are types of the database itself, such as `pg/numeric`. A data type has a name in the database, parameters and values, and decides in which form the contract stores a value, for example a default. A decimal stands there as text, so no digit is lost.

The two are kept apart because a data type can have several codecs.[^POS-77408] For `pg/numeric`, one gives a `BigNumber`, another gives text. If each codec chose the form in the contract, the same written default would stand there differently, depending on the codec of its field, and every tool that compares contracts would need code for this. As it is, another codec by itself changes neither the stored default nor the column ([ADR 254](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-31793]

If the team switches `total` to `as: string`, the column therefore stays as it is, and only `codecId` changes in the contract. The `codecId` of a column stands in the section `storage`, whose hash tells one contract from another in migrations. So `migration plan` writes a migration that leads to the new contract, but it has no operations ([Data contract](data-contract.md#hashes-identify-a-contract-and-db-verify-compares-the-databases-schema-with-it), [ADR 322](../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).[^POS-36520]

## `contract emit` refuses a default that doesn't fit its column

In the Prisma schema, the team writes `@default(0)`. Prisma ORM first determines the data type of this value: `0` is a small integer, and `19.90` a decimal number.[^POS-43504] It doesn't read the digits into a JavaScript `number`, which would turn `100000000000000099` into `100000000000000100` before anything could check it.[^POS-70539]

Then the data type of the column decides whether it takes the value. It takes its own values, and those of other types for which it declares a *cast*, a conversion into its own values.[^POS-14782] The declaration belongs to the type that receives the value, because only the author of this type knows what the database takes.[^POS-14782] If there is no cast, or the value doesn't fit, `contract emit` refuses the default ([ADR 254](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-33953]

In the example, `numeric` has a cast from integers. So `@default(0)` is accepted, and the contract stores `"0.00"`, with the two digits after the point that the column has. `@default(0.005)` is refused, because it has three.

A date, a JSON document or bytes are written with a *tag* that says what the text is, as in `` date`2027-03-14` ``.[^POS-79581] An expression that the database computes has the tag `sql`, except for its functions `now()` and `autoincrement()`.[^POS-65597] In a TypeScript contract, every other default is a value of TypeScript.[^POS-90708] The codec converts it, the data type gives it its form, and the same default gives the same contract.[^POS-90708] More on this is on [How a default is written and stored](types-and-values/values-in-the-contract.md).

## The codec converts each value on its way to the database and back

The shop stores an order:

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

| Where | The total |
| --- | --- |
| In the application | `new BigNumber('19.90')` |
| From the codec to the driver | the text `19.9`, because a `BigNumber` keeps no trailing zeros |
| In the column | `19.90` |
| From the driver to the codec | the text `19.90`, as PostgreSQL prints it |
| In `order.total` | a `BigNumber` that is equal to 19.9 |

A codec doesn't rely on what the driver's library makes of a value.[^POS-87037] Such libraries differ: one returns a timestamp as a JavaScript `Date`, another as text. If codecs had to deal with this, nobody could exchange a driver without checking every codec. So the driver for PostgreSQL passes on each value as the text that the server prints, or as bytes.[^POS-43487] The same codec also reads the rows that `include` loads. If the database returns these as JSON, it writes each value there in a form that the codec asks for and reads exactly.[^POS-80601] So a field has the same value in both.[^POS-23205]

A query notes the codecs of its parameters and results while it is built.[^POS-13202] A value for which none is known, such as some computed ones, arrives as the text of the server.[^POS-23866] If a stored value can't be read, the query fails, and the error names the column from which it comes.[^POS-62855] A codec can also wait for something, such as a key with which it decrypts a value.[^POS-62699] The application still gets finished values in its rows ([ADR 212](../../architecture%20docs/adrs/ADR%20212%20-%20AST-bound%20codec%20resolution.md), [ADR 204](../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)).[^POS-62699]

## Prisma ORM reads a `BigInt` or a `Decimal` with all its digits, or reports an error

A JavaScript `number` is exact for integers only up to 2^53 − 1. Beyond that, it is rounded without an error. So a `BigInt` field, such as `orderNo`, is read as a JavaScript `bigint`.[^POS-90240] A `Decimal` field is read as a `BigNumber` from the library `bignumber.js`, which adds, subtracts and multiplies exactly ([ADR 316](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md), [ADR 322](../../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).[^POS-69697]

A JavaScript `bigint` can be inconvenient, for example because `JSON.stringify` refuses it. If its numbers stay small enough, the team writes `BigInt(as: number)`. A value that is too large for a `number` is then an error, both when it is read and when it is written.[^POS-36737]

`count`, and `sum` over fields such as `Int` and `BigInt`, also return a `number`, and fail rather than round it.[^POS-11326][^POS-73842] `countBigInt` and `sumBigInt` return a `bigint`.[^POS-18820] The `sum` of a decimal field stays in the type of the field, so for all totals it is a `BigNumber` ([ADR 347](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate's%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-30651]

This is a rule for reading such fields, and for counting and adding integers.[^POS-21531] Elsewhere, digits can be lost, for example:

- **The database rounds a value that the application writes** if the column has fewer digits after the point.[^POS-27410] A total of 19.999 becomes 20.00, because the column is a `numeric(10,2)`. A default with three digits is refused.
- **`avg` over integers returns a rounded `number`.**[^POS-63630] `avgDecimal` returns the decimal number that the database has computed, as text.
- **A `Float` field** has limited precision in the database already.
- **Numbers inside a JSON document** become a JavaScript `number`.

## `DateTime` is read as a JavaScript `Date`, and calendar dates as text

A JavaScript `Date` is a moment in time. This is right for `placedAt`, so the convenience type `DateTime` gives one.[^POS-69131] It is wrong for a calendar date such as `deliverOn`. Midnight on 14 March in Berlin is still 13 March in UTC, so the day before could be stored. For a calendar date, a time of day or a duration, JavaScript has types only on some platforms. So Prisma ORM's types `Date`, `Time` and `Duration` give text in ISO 8601, such as `"2027-03-14"`.[^POS-40743] Reading a calendar date or a time of day as a JavaScript `Date` isn't offered ([ADR 279](../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-45872]

A JavaScript `Date` has milliseconds, so the column of a `DateTime` stores three digits after the second. If a column stores more, the others are dropped when it is read.[^POS-85659] The team keeps them with `as: string` or `as: temporal`, whose columns store six digits by default. The second gives values of `Temporal`, newer JavaScript types for dates and times, and also works for `Date` and `Time`. An application that wants them where `Temporal` is missing has to load it.[^POS-21259] Prisma ORM never sets a global `Temporal`, and accepts values from any implementation of it.[^POS-41908] As text, a `timestamptz` is given in UTC, whatever time zone the connection to the database has set.[^POS-29025]

## On PostgreSQL, a check constraint enforces an enum

The status of an order is `open`, `paid` or `shipped`. The values are stored as text, and the table gets a *check constraint*, a condition that PostgreSQL checks at each write.[^POS-41467] It refuses other values. The contract contains the values and also this check, because the same contract could otherwise mean different schemas, depending on what Prisma ORM chooses when it creates the table ([ADR 157](../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md)).[^POS-26477]

PostgreSQL also has enum types of its own. Prisma ORM doesn't use them for an `enum` in the contract, because they are hard to change.[^POS-43290] A value can't be removed from such a type without building it anew, and a new value can't be used in the same transaction that adds it. With a check constraint, adding or removing a value is an ordinary change to the table. Enum types that a database already has, such as those of Supabase, can still be used ([ADR 286](../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md)).[^POS-93819]

A contract can say of a table that Prisma ORM doesn't manage its schema, or only creates it ([The contents of `contract.json`](data-contract/contract-json.md)). Prisma ORM adds no check there.[^POS-53769] All other tables get it, and there is no option to leave it out, because TypeScript would then promise something that the database doesn't enforce.[^POS-15771] A field that has to accept other values isn't typed by the enum ([ADR 244](../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md)).

`order.status` has the type `'open' | 'paid' | 'shipped'`. `db.enums.public.OrderStatus.values` has the list at run time.[^POS-92972] Other databases enforce an enum in [other ways](types-and-values/enums-and-structured-data.md).

## Structured data is a value object if the team knows its fields, and otherwise JSON

The `address` of an order consists of several fields. The team describes such data once, here as `Address`, and Prisma ORM calls it a *[value object](../glossary.md#value-object)*.[^POS-15028] Each of its fields has a type of its own, as in a model, and TypeScript knows them. On PostgreSQL, the address is stored in a `jsonb` column.[^POS-60882] If Prisma ORM manages the table, a check constraint ensures that all required fields are there and no unknown ones.[^POS-43202] When something is a value object, and when a model, is explained on [Data contract](data-contract.md#models-have-an-identity-and-value-objects-such-as-an-address-dont).

If the shop later stores the answer of its payment provider, it doesn't know the fields. It then uses `payment Json(storage: jsonb)?`, and gets a JSON value without further types. PostgreSQL has two column types for JSON. It can compare and index only `jsonb`, which would suit most applications better. `Json` alone still means `json`, because this is the exact name of that type, and because existing models with `Json` would otherwise get another column ([ADR 316](../../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)).[^POS-20206]

## `@default` lets the database supply a missing value, and `@onCreate` the client

If a query creates an order without a certain field, `@default` lets the database supply the value, as for `status`.[^POS-74365] With `@onCreate`, the *client*, the part of Prisma ORM that runs inside the application, generates it before it sends the row.[^POS-53906] `@onUpdate` does the same for an update that sets at least one field. Two kinds of attribute are used so that whoever reads the model sees who writes the value ([ADR 275](../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-30401]

If several of them could supply the value, this order applies ([ADR 158](../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md)):

1. The value that the caller has given, also `null` if the field allows it.[^POS-41214]
2. The value that the client generates.
3. The default of the database.
4. If there is none of these, and the column can't be `NULL`, the write is refused.[^POS-34711]

`placedAt` has both attributes: the client writes the time for an order that is created through Prisma ORM, and the database for all others.[^POS-97673]

The contract contains no code for this.[^POS-84006] It names a *generator*, the part of the client that makes the value: the function `uuid(7)` in the model becomes the generator `uuidv7`.[^POS-22880] This stands in the section `execution`. Migrations tell contracts apart by the hash of `storage`. So another generator needs no migration, unlike another codec.[^POS-69525] More on this is on [Generated values](types-and-values/generated-values.md).

## The codec of a field determines its TypeScript type and its operators

For a field with a single value, the contract names the codec, which determines the TypeScript type.[^POS-58788] An enum usually narrows it to its values, and a value object has the types of its fields. This never depends on the packages that are loaded when the application starts.[^POS-58788] So an editor and CI show the same type, without running anything ([ADR 131](../../architecture%20docs/adrs/ADR%20131%20-%20Codec%20typing%20separation.md)).

A codec also declares what queries can do with its values: compare them for equality, order them, calculate with them, treat them as text, or use them as a condition. These are its *traits*. If an operator needs a trait, a query offers it only for a field whose codec has this trait.[^POS-39212] Orders can be sorted by `total`, for example. For `payment`, there is no "greater than": TypeScript reports it, and the method doesn't exist at run time either.[^POS-55133] This needs no list of types, so it also works for a type that an extension adds ([ADR 202](../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md)).[^POS-39212]

## Column types come from targets and extensions, and not from the core

The PostgreSQL target describes the data type `pg/numeric` and contains its codecs.[^POS-32364] An *[extension](../glossary.md#extension)*, a package that adds something to Prisma ORM, brings types in the same way, such as `pgvector.Vector(1536)` ([Adding a type](types-and-values/adding-a-type.md), [Extensions](extensions.md)). The *core*, the part that is the same for all databases, has no type of any database.[^POS-78413] It defines in which form a target or an extension describes a type, and the rules by which their types are combined. If two of them bring a type with the same name, this is an error, and none replaces the other.[^POS-58262] Only types that belong to a target, or to a whole *[family](../glossary.md#family)* of databases such as SQL, have names without a prefix.[^POS-98244] So what a name means never depends on the order in which packages are loaded ([ADR 170](../../architecture%20docs/adrs/ADR%20170%20-%20Pack-provided%20type%20constructors%20and%20field%20presets.md)).[^POS-58262]

In TypeScript, an extension can give its values a type of their own, such as `Vector<1536>`, so that they can't be mixed up with others.[^POS-64305] If the application lacks a codec that its contract names, this is an error.[^POS-71403]

For a type that neither the target nor an extension knows, the team writes `Raw` with the name that the database gives it, as in `` area Raw(sql`circle`)? ``.[^POS-38374] Prisma ORM creates and verifies the column.[^POS-38374] It passes the values through as they are, so TypeScript shows them as `unknown`, and the ORM client can't filter or sort by them.[^POS-64506] Raw SQL can ([ADR 273](../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).
