---
type: Subject Page
title: "How a default is written and stored"
description: "How a default or another written value gets its type, which types take values of which others, in which form the contract stores numbers, dates and documents, how lists and null are written, and how a default in a database is compared with the contract. For example: a written number has the smallest type into which it fits, and a wider integer column takes it by a cast. Why a data type decides this, and not a codec, is on \"Types and values\"."
x-presents: [POS-49388]
x-belongs-to: /design/subjects/types-and-values.md
---

# How a default is written and stored

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

The *contract*, the file that describes the data that the application needs, also contains single values: above all defaults and the values of enums. In a Prisma schema, the `10` and the `2` in `Decimal(precision: 10, scale: 2)` are such values, too. All values that are written out follow one rule. (`now()` is the call of a function, and `@default(open)` refers to a value of an enum, so they need no type of their own.) Prisma ORM first gives the written text a *data type*, the type of a value that it stores or passes to the database, such as `pg/int8`. Then the type that receives the value takes it or refuses it.[^POS-43504] The rule is the same for each of them because they are the same thing: a value in a place that expects a certain type ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-26571]

[^POS-43504]: **POS-43504.** Prisma ORM must first determine the data type of a written value, and then ask the type of the column whether it takes it. *Applies to:* Values that are written out in a Prisma schema. In TypeScript, the codec of the field converts the value. *Why:* [Types and values](../types-and-values.md#contract-emit-refuses-a-default-that-doesnt-fit-its-column)
[^POS-26571]: **POS-26571.** All values that are written out in a Prisma schema must follow one rule: the text gets a data type, and the type that receives the value takes or refuses it. *Applies to:* Defaults, values of enums, values in `@@base`, and arguments of types and built-in functions. A function of an extension may check its arguments in another way. A call such as `now()`, the name of an enum's value, and the names after `storage` and `as` in a convenience type need no type. *Why:* [Enums and structured data](enums-and-structured-data.md#an-enum-isnt-a-type-but-restricts-a-columns-values)

## Prisma ORM recognizes the type of a value by how it is written

Text in quotes is text, and `true` and `false` are boolean values. A number gets a type by its size: on PostgreSQL, an integer has the smallest of `int2`, `int4` and `int8` into which it fits.[^POS-49388] A larger integer, or a number with a decimal point, is a `numeric`.

[^POS-49388]: **POS-49388.** A written number must get its type by its size: on PostgreSQL, an integer the smallest of `int2`, `int4` and `int8` into which it fits, and every other number `numeric`. *Applies to:* Numbers in a Prisma schema. Each target decides its own types for this.

On PostgreSQL, other kinds of values, such as dates, documents and bytes, are written with a *tag* that names the type of the text:[^POS-79581]

[^POS-79581]: **POS-79581.** A date, a time, a duration, a JSON document or bytes must be written in a Prisma schema with a tag that names the type of the text, and not as text in quotes. *Applies to:* Every such value in a schema for Prisma 8, with one exception: on MongoDB, a calendar date (`Date`) is written as text in quotes, because the tag `date` there means a moment. Types whose values are text, such as `varchar` and `uuid`, take text in quotes. In the schema of an earlier Prisma version, such defaults are in quotes, and Prisma ORM reads them as that version meant them. *Why:* [Types and values](../types-and-values.md#contract-emit-refuses-a-default-that-doesnt-fit-its-column)

```prisma
settings  Json     @default(json`{ "plan": "free" }`)
opensOn   Date     @default(date`2027-03-14`)
expiresAt DateTime @default(sql`(now() + '7 days'::interval)`)
```

The type to which a tag belongs reads the text, and refuses it if it isn't a document, a date and so on.[^POS-45125] `@default("{}")` on a JSON field would be the text `{}`, and no document, so it is refused, and the message shows the tag.[^POS-58102] An extension puts its own name before its tags.[^POS-98244]

[^POS-45125]: **POS-45125.** The type to which the tag of a literal belongs must read the text, refuse it if it isn't one of its values, and bring it into the form that the contract stores. *Applies to:* Every tagged literal in a Prisma schema, such as `json`. The text of `sql` isn't interpreted. The contract stores the value where any other value would stand. *Why:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#raw-sql-needs-the-sql-tag)
[^POS-58102]: **POS-58102.** If text in quotes is given to a type that needs a tag, the message must show the tag. *Applies to:* Every such type in a Prisma schema.
[^POS-98244]: **POS-98244.** The types and tags that an extension adds must have the name of the extension as a prefix, as in `pgvector.Vector(1536)`. *Applies to:* Every extension. Only the family and the target add such names without a prefix, although they can have one, too, as in `pg.enum(…)`. *Why:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function), [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions-and-not-from-the-core)

`sql` is different, because Prisma ORM doesn't interpret the SQL in it.[^POS-52348] A text with a semicolon, a comment, `$$` or the word `SELECT` is refused, because a default has to be a single expression. So is a text that is exactly `now()` or `autoincrement()`, which are written without the tag.[^POS-14771] An expression has a type of its own, and `@default` takes it for any column.[^POS-83920] No type takes it as one of its values.

[^POS-52348]: **POS-52348.** `contract emit` must not interpret raw SQL in a contract source, and only bring its white space into one form, such as by removing the indentation that all lines share. *Applies to:* Raw SQL in a Prisma schema and in TypeScript. This can change a string constant that spans several lines. Two places check the form of the text: a default is refused for example with a semicolon or a comment, because it has to be a single expression, and the text in `Raw` has to be a single type name. The exception in TypeScript is `.default({ kind: 'function', expression })`, which stores its text as it is written, without these checks. `db verify` and migrations parse a default only to compare it with the one that the database reports. *Why:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#raw-sql-needs-the-sql-tag)
[^POS-14771]: **POS-14771.** Prisma ORM must refuse a default with the tag `sql` that contains a semicolon, a comment, `$$` or the word `SELECT`, or that is exactly `now()` or `autoincrement()`. *Applies to:* Defaults on SQL databases, in a Prisma schema and in TypeScript. A default has to be a single expression, and `now()` and `autoincrement()` are written without the tag.
[^POS-83920]: **POS-83920.** `@default` must take an expression with the tag `sql` for a column of any type. *Applies to:* SQL databases, also for lists and raw columns, if the text passes the checks for defaults. Prisma ORM doesn't check whether the expression gives a value of the column's type: the database reports this when the migration runs.

## A column takes a default of another type only if the column's type declares a cast

A type takes its own values. For other types, it can declare a *cast*.[^POS-14782] The cast for `int8` turns an `int2` into the form that `int8` has in the contract. The one for `jsonb` takes a `json` document unchanged. An extension declares casts in the same way: the vectors of pgvector take a list of numbers.[^POS-14782]

[^POS-14782]: **POS-14782.** Only the type that receives a value may declare a cast, a conversion of another type's values into its own, and without a cast, it takes only its own values. *Applies to:* Every data type, also those of extensions. A cast is applied to values that are written in a contract source, and not to those of queries. *Why:* [Types and values](../types-and-values.md#contract-emit-refuses-a-default-that-doesnt-fit-its-column)

A cast can refuse a value, for example one that is too large for a floating-point number.[^POS-53238] But it never makes another kind of value out of a text.[^POS-93241] A date column of PostgreSQL doesn't take `"2027-03-14"` in quotes, because it would otherwise have to accept any text at first, and the tag says better what is meant. Types whose values are text, such as `varchar` and `uuid`, take text in quotes. So do decimals on MySQL and SQLite.[^POS-93241]

[^POS-53238]: **POS-53238.** A cast may refuse a value that the receiving type can't take. *Applies to:* Every cast, for example a number that is too large for a floating-point type.
[^POS-93241]: **POS-93241.** A cast must not make another kind of value out of a text. *Applies to:* Every cast, so a date column on PostgreSQL doesn't take a date in quotes. Types whose values are text take text in quotes. So do decimals on MySQL, MariaDB and SQLite, as in `@default("12.50")`, and calendar dates on MongoDB.

There is no central table of conversions, because it couldn't know the types of extensions.[^POS-26550] If there is no cast, `contract emit` refuses the value where it stands.[^POS-33953] For `@default(3000000000)` on an `Int`, it says that a number is expected which `int4` can represent, and that this one is an `int8`.

[^POS-26550]: **POS-26550.** There must be no central table of conversions between types. *Applies to:* Every data type, because such a table couldn't know the types of extensions.
[^POS-33953]: **POS-33953.** `contract emit` must refuse a written default if it is neither a value of the column's type nor of a type for which this type has a cast, or if the value doesn't fit. *Applies to:* Every default that is written as a value: it is refused, and not rounded, such as `@default(0.005)` on a column with two digits. The exception is a floating-point column such as `Float`, which takes the nearest number that it can hold, and refuses only one that is out of its range. An expression with the tag `sql` isn't compared with the type of the column, but its text has to pass the checks for defaults. *Why:* [Types and values](../types-and-values.md#contract-emit-refuses-a-default-that-doesnt-fit-its-column)

## The data type, and not the codec, decides how the contract stores a default

The same value can be written in different ways, such as `1.5` and `1.50`. The data type brings it into its own form:[^POS-59997][^POS-68023]

[^POS-59997]: **POS-59997.** The data type must bring a written value into the form in which the contract stores it, and no codec may store it in another. *Applies to:* Every value in a contract, so the same default stands there in the same way whichever codec the field has.
[^POS-68023]: **POS-68023.** The contract must store integers of 64 bits and decimals as text, dates and times in ISO 8601, and bytes as base64. *Applies to:* Defaults and other values in a contract for PostgreSQL. A `timestamptz` is stored in UTC, and smaller integers are JSON numbers. MySQL stores bytes as hexadecimal text.

| Type | Form in the contract |
| --- | --- |
| `int4` | a JSON number |
| `int8`, `numeric` | digits as text. With a scale of 2, `1.5` is stored as `"1.50"` |
| `json`, `jsonb` | the document |
| `timestamptz` | the moment in UTC, as in `2027-03-14T00:00:00Z` |
| `date`, `time`, `interval` | text in ISO 8601 |
| `bytea` | base64 |
| `uuid` | lower case |

For some types, such as `uuid`, this is the form that the database itself prefers.[^POS-68998] For most types, equal values thus have the same form. Some keep how a value was written, such as a `numeric` without a scale: there, `0.5` and `0.50` remain two texts. Such a type says itself which of its values are equal, and an enum with the value `0.5` also accepts `0.50`.[^POS-71754] So whether a value belongs to an enum doesn't depend on the codec of the field.[^POS-56492]

[^POS-68998]: **POS-68998.** If the database normalizes how a value is written, the contract must store it in the database's form, unless the data type defines another one. *Applies to:* For example lower case for `uuid`, and two digits after the point for `numeric(10,2)`. Data types with a form of their own are those for dates and times (ISO 8601), bytes (base64) and `money` (digits without a symbol).
[^POS-71754]: **POS-71754.** If a data type keeps how a value was written, and the database takes differently written values for equal, the data type must say itself which are equal. *Applies to:* For example `numeric` without a scale, so an enum with the value `0.5` also accepts `0.50`. Durations that are stored as text, and decimals on SQLite, are equal only if their text is.
[^POS-56492]: **POS-56492.** Whether a value belongs to an enum must be decided by the data type's equality, and not by the codec of the field. *Applies to:* Every enum.

Dates and times are read by fixed rules, and never with the clock or the time zone of the machine.[^POS-62248] So the same text gives the same value everywhere. The types for dates also have an earliest value, on PostgreSQL that of the database, and a latest one, beyond which some of their codecs couldn't read a date.[^POS-67757] `infinity` is a value of these types as well, but only the codecs that give text can read it.[^POS-29699]

[^POS-62248]: **POS-62248.** Dates and times in a contract source must be read by fixed rules, and never with the clock or the time zone of the machine. *Applies to:* Every such value, so the same text gives the same value everywhere.
[^POS-67757]: **POS-67757.** The types for dates and moments must refuse a written value before an earliest and after a latest one. *Applies to:* Values in a contract on SQL databases. On PostgreSQL, the earliest is that of the database, and beyond the latest, some codecs couldn't read a date. `infinity` and `-infinity` are accepted there.
[^POS-29699]: **POS-29699.** `infinity` can be read only by the codecs that give text. *Applies to:* The types for dates and moments on PostgreSQL. The other codecs refuse it.

The parameters, such as `10` and `2`, limit the values, and don't make a new type: `numeric(10,2)` is still `numeric`.[^POS-95248] In a TypeScript contract, `.default()` gets a value of TypeScript, so a date or a document needs no tag.[^POS-90708] The codec of the field converts it, and the data type then checks it and gives it its form. No codec converts what the database computes: `.default(now())`, `.default(autoincrement())`, or another expression with its tag, as in `` .default(sql`gen_random_uuid()`) ``.[^POS-90708]

[^POS-95248]: **POS-95248.** The parameters of a data type must limit its values, and not make a new type. *Applies to:* Every data type with a name of its own, so `numeric(10,2)` is still `numeric`. A column with other parameters still differs for `db verify` and migrations. For a raw column and a native enum type of PostgreSQL, the parameter is the name of the database's type.
[^POS-90708]: **POS-90708.** In a TypeScript contract, a default must be a value of TypeScript, which the codec of the field converts and the data type then checks, and it must give the same contract as in a Prisma schema. *Applies to:* Every default that is a value. What the database computes is written as `.default(now())`, `.default(autoincrement())` or with the tag `sql`. *Why:* [Types and values](../types-and-values.md#contract-emit-refuses-a-default-that-doesnt-fit-its-column)

## A list and its elements are nullable independently

| In the Prisma schema | In TypeScript |
| --- | --- |
| `String[]` | a list of texts |
| `String?[]` | a list whose elements can be `null` |
| `String[]?` | a list of texts, or `null` |
| `String?[]?` | both[^POS-39369] |

[^POS-39369]: **POS-39369.** Whether a list can be `null` and whether its elements can must be stated separately. *Applies to:* Every list, as in `String?[]` and `String[]?`.

PostgreSQL can't express in the type of a column that the elements of a list must not be `NULL`. So Prisma ORM adds a check constraint if they must not, in each table that it manages.[^POS-68294] There is no option to leave it out, because TypeScript would then promise more than the database ensures.[^POS-68294] When a contract is made from a database without such a check, the list is therefore written as `String?[]`, and the same is done for a schema of Prisma 7, which never created one ([ADR 258](../../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md)).[^POS-96002]

[^POS-68294]: **POS-68294.** Prisma ORM must add a check constraint for a list whose elements must not be `NULL`. *Applies to:* Array columns on PostgreSQL, in tables with the control policy `managed`. There is no option to leave it out. A list of value objects is a `jsonb` column and has the check for value objects instead.
[^POS-96002]: **POS-96002.** A list from a database without Prisma ORM's own check on its elements must be written as one whose elements can be `null`. *Applies to:* `contract infer` on PostgreSQL, which recognizes the check by its name. A check that somebody has written by hand doesn't count, and is written as `@@check`. In the schema of a Prisma 7 project as a contract source, every list is read in this way, because Prisma 7 never created such a check.

## `db verify` compares defaults by value, and not by text

PostgreSQL prints a default in its own words: `'2027-03-14 00:00:00+00'::timestamp with time zone`. Prisma ORM takes the value out of this text and reads it with the codec of the column. Then it compares two values, and not two texts.[^POS-24474] In a `numeric` without a scale, `1.50` and `1.5` are the same default for a field that is read as a `BigNumber`. For one that is read as text, they differ. Migrations, too, write a default through the codec, so that it is the same text that the codec writes for a row.[^POS-64261] For a `BigNumber`, the `"1.50"` in the contract becomes `1.5` in the migration. A column with two digits after the point still stores `1.50`. If the default is an expression, such as `now()`, Prisma ORM parses the one in the contract and the one that the database reports, and compares the results.[^POS-35173] So it doesn't matter if the database writes the expression in another way. If the field is read as a JavaScript `Date`, a difference of less than a millisecond isn't reported.

[^POS-24474]: **POS-24474.** `db verify` and migrations must compare a default as a value that the codec of the column has read, and not as text. *Applies to:* Defaults that are values, on SQL databases. The codec reads the default that the database reports, and also the one in the contract if the same value can otherwise stand there in another form: `1.50` and `1.5` are the same default for a field that is read as a `BigNumber`. If the field is read as text, they differ in a `numeric` without a scale. If it is read as a JavaScript `Date`, a difference below a millisecond isn't reported. `migration plan` can compare two contracts without a database.
[^POS-64261]: **POS-64261.** Migrations must write a default through the codec of the column, so that it is the same text that the codec writes for a row. *Applies to:* Defaults that are values, on SQL databases.
[^POS-35173]: **POS-35173.** If a default is an expression, `db verify` and migrations must parse the two expressions that they compare, and compare the results. *Applies to:* SQL databases, for the expression in the contract and the one that the database reports, so another spelling of the same expression by the database is no difference. If `migration plan` compares two contracts, both expressions come from them. Two different expressions with the same result do differ. An expression that is only a literal, such as `` sql`'hello'::bytea` ``, is compared as a value if the codec of the column can read it.

The type of a column is compared in a similar way. The database may call it `integer` and the migration `int4`: both are names of the same data type, so there is no difference.[^POS-84421] A type that is stored as another one, such as `DateTime` on SQLite, is compared as that one.[^POS-84421] If the database reports a type that no package knows for a column of the contract, `db verify` reports a difference that contains its name. If the column is a raw column with this name, there is no difference.[^POS-42316]

[^POS-84421]: **POS-84421.** `db verify` and migrations must compare the type of a column by the data type as which it is stored, its parameters and whether it is a list, and not by the name that the database prints. *Applies to:* SQL databases. A type that is stored as another one is compared as that one: a `DateTime` on SQLite as `text`, for example. A raw column is the exception, which is compared by its text.
[^POS-42316]: **POS-42316.** If the database reports a type that no package knows for a column of the contract, `db verify` must report a difference that contains its name. *Applies to:* SQL databases. If the column is a raw column with this name, there is no difference. Columns that the contract doesn't mention are reported only with `--strict`.

## Prisma ORM refuses dates and `money` values in an ambiguous format

PostgreSQL prints dates in a style that can be set for each connection. Prisma ORM needs the ISO style, and the driver ensures it on every connection.[^POS-24468] If a value still arrives in another style, the codec refuses it.[^POS-32814] It would otherwise have to guess whether `03/04/2027` is in March or April.

[^POS-24468]: **POS-24468.** PostgreSQL's driver must ensure on every connection that dates are printed in the ISO style. *Applies to:* PostgreSQL, also on connections of a pool that the application has passed.
[^POS-32814]: **POS-32814.** A codec must never change a setting of the session, and if it can't read a value because of one, it must refuse the value and name the setting. *Applies to:* Every codec. *Why:* [Target descriptor, adapter and driver in detail](../databases/parts.md#in-an-application-the-driver-is-created-without-a-url-and-connected-later-with-connect)

Amounts of the type `money` are printed as the setting `lc_monetary` says, with a symbol and separators of a country. Here, the client doesn't change the setting, because some connection poolers refuse a connection that asks for it, whether or not the application uses `money`.[^POS-87923] The database has to print amounts as in `$1,234.56`. A read in another form fails, and the error says what has to be set.[^POS-18073] Under a setting whose currency doesn't have two digits after the point, an amount can even be stored wrongly when it is written, so the setting has to be right before the first write ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).

[^POS-87923]: **POS-87923.** The client must not change the setting `lc_monetary`, and the team has to make sure that the database prints amounts as in `$1,234.56`. *Applies to:* PostgreSQL, for columns of the type `money`, because some poolers refuse a connection that asks for the setting. `C`, `POSIX` and `en_US` print this form. It has to be right before the first write. The commands of Prisma ORM set `lc_monetary=C` themselves when they read a schema or run a migration.
[^POS-18073]: **POS-18073.** If an amount of the type `money` arrives in another form than `$1,234.56`, reading it must fail with an error that says what has to be set. *Applies to:* PostgreSQL. `-$1,234.56` and a plain number such as `12.50` can be read, too.

## The contract states the data type, although the codec implies it

The data type, such as `pg/numeric`, says how a value is stored, and the codec converts it for the application. On a given database, each codec belongs to one data type, so the contract could leave the data type out.[^POS-63389] It is there for two reasons. The storage hash covers the type of the column in this way.[^POS-56881] And a tool that has none of the packages can still read it. `contract emit` writes it, and the team never does.[^POS-84242] If the two don't match in a contract, for example because somebody has edited it, the commands of Prisma ORM refuse to load it.[^POS-17292] The same applies to a default that its type doesn't hold.[^POS-74581]

[^POS-63389]: **POS-63389.** On a given database, each codec must belong to exactly one data type. *Applies to:* Every codec. For a codec that several SQL databases share, such as `sql/varchar@1`, each target names its own data type.
[^POS-56881]: **POS-56881.** The contract must state the data type of a column although it follows from the codec, so that the storage hash covers it and a tool without the packages can read it. *Applies to:* Every column of a SQL contract.
[^POS-84242]: **POS-84242.** `contract emit` must write the data type of a column, and the team never does. *Applies to:* Every column of a SQL contract.
[^POS-17292]: **POS-17292.** The commands must refuse to load a contract in which the data type of a column doesn't match its codec. *Applies to:* SQL contracts, for example if somebody has edited the file.
[^POS-74581]: **POS-74581.** The commands must refuse to load a contract with a default that the data type of its column doesn't hold, and name the column. *Applies to:* SQL contracts, for defaults that are values, for example if somebody has edited the file.
