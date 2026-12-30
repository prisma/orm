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

## Prisma ORM recognizes the type of a value by how it is written

Text in quotes is text, and `true` and `false` are boolean values. A number gets a type by its size: on PostgreSQL, an integer has the smallest of `int2`, `int4` and `int8` into which it fits.[^POS-49388] A larger integer, or a number with a decimal point, is a `numeric`.

On PostgreSQL, other kinds of values, such as dates, documents and bytes, are written with a *tag* that names the type of the text:[^POS-79581]

```prisma
settings  Json     @default(json`{ "plan": "free" }`)
opensOn   Date     @default(date`2027-03-14`)
expiresAt DateTime @default(sql`(now() + '7 days'::interval)`)
```

The type to which a tag belongs reads the text, and refuses it if it isn't a document, a date and so on.[^POS-45125] `@default("{}")` on a JSON field would be the text `{}`, and no document, so it is refused, and the message shows the tag.[^POS-58102] An extension puts its own name before its tags.[^POS-98244]

`sql` is different, because Prisma ORM doesn't interpret the SQL in it.[^POS-52348] Only a text with a semicolon, a comment, `$$` or the word `SELECT` is refused, because a default has to be a single expression.[^POS-14771] An expression has a type of its own, and `@default` takes it for any column.[^POS-83920] No type takes it as one of its values.

## A column takes a default of another type only if the column's type declares a cast

A type takes its own values. For other types, it can declare a *cast*.[^POS-14782] The cast for `int8` turns an `int2` into the form that `int8` has in the contract. The one for `jsonb` takes a `json` document unchanged. An extension declares casts in the same way: the vectors of pgvector take a list of numbers.[^POS-14782]

A cast can refuse a value, for example one that is too large for a floating-point number.[^POS-53238] But it never makes another kind of value out of a text.[^POS-93241] A date column of PostgreSQL doesn't take `"2027-03-14"` in quotes, because it would otherwise have to accept any text at first, and the tag says better what is meant. Types whose values are text, such as `varchar` and `uuid`, take text in quotes.

There is no central table of conversions, because it couldn't know the types of extensions.[^POS-26550] If there is no cast, `contract emit` refuses the value where it stands.[^POS-33953] For `@default(3000000000)` on an `Int`, it says that a number is expected which `int4` can represent, and that this one is an `int8`.

## The data type, and not the codec, decides how the contract stores a default

The same value can be written in different ways, such as `1.5` and `1.50`. The data type brings it into its own form:[^POS-59997]

| Type | Form in the contract |
| --- | --- |
| `int4` | a JSON number |
| `int8`, `numeric` | digits as text. With a scale of 2, `1.5` is stored as `"1.50"` |
| `json`, `jsonb` | the document |
| `timestamptz` | the moment in UTC, as in `2027-03-14T00:00:00Z` |
| `date`, `time`, `interval` | text in ISO 8601 |
| `bytea` | base64 |
| `uuid` | lower case |

If the database itself has a preferred form, as for `uuid`, the contract uses that one.[^POS-68998] For most types, equal values thus have the same form. Some keep how a value was written, such as a `numeric` without a scale: there, `0.5` and `0.50` remain two texts. Such a type says itself which of its values are equal, and an enum with the value `0.5` also accepts `0.50`.[^POS-71754] So whether a value belongs to an enum doesn't depend on the codec of the field.[^POS-56492]

Dates and times are read by fixed rules, and never with the clock or the time zone of the machine.[^POS-62248] So the same text gives the same value everywhere. The types for dates also have an earliest value, on PostgreSQL that of the database, and a latest one, beyond which some of their codecs couldn't read a date.[^POS-67757] `infinity` is a value of these types as well, but only the codecs that give text can read it.[^POS-29699]

The parameters, such as `10` and `2`, limit the values, and don't make a new type: `numeric(10,2)` is still `numeric`.[^POS-95248] In a TypeScript contract, `.default()` gets a value of TypeScript, so a date or a document needs no tag.[^POS-90708] The codec of the field converts it, and the data type then checks it and gives it its form. No codec converts what the database computes: `.default(now())`, `.default(autoincrement())`, or another expression with its tag, as in `` .default(sql`gen_random_uuid()`) ``.[^POS-90708]

## A list and its elements are nullable independently

| In the Prisma schema | In TypeScript |
| --- | --- |
| `String[]` | a list of texts |
| `String?[]` | a list whose elements can be `null` |
| `String[]?` | a list of texts, or `null` |
| `String?[]?` | both[^POS-39369] |

PostgreSQL can't express in the type of a column that the elements of a list must not be `NULL`. So Prisma ORM adds a check constraint if they must not, in each table that it manages.[^POS-68294] There is no option to leave it out, because TypeScript would then promise more than the database ensures.[^POS-68294] When a contract is made from a database without such a check, the list is therefore written as `String?[]`, and the same is done for a schema of Prisma 7, which never created one ([ADR 258](../../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md)).[^POS-96002]

## `db verify` compares defaults by value, and not by text

PostgreSQL prints a default in its own words: `'2027-03-14 00:00:00+00'::timestamp with time zone`. Prisma ORM takes the value out of this text and reads it with the codec of the column. Then it compares two values, and not two texts.[^POS-24474] In a `numeric` without a scale, `1.50` and `1.5` are the same default for a field that is read as a `BigNumber`. For one that is read as text, they differ. Migrations, too, write a default through the codec, so that it is the same text that the codec writes for a row.[^POS-64261] For a `BigNumber`, the `"1.50"` in the contract becomes `1.5` in the migration. A column with two digits after the point still stores `1.50`. If the default is an expression, such as `now()`, Prisma ORM parses the one in the contract and the one that the database reports, and compares the results.[^POS-35173] So it doesn't matter if the database writes the expression in another way. If the field is read as a JavaScript `Date`, a difference of less than a millisecond isn't reported.

The type of a column is compared in a similar way. The database may call it `integer` and the migration `int4`: both are names of the same data type, so there is no difference.[^POS-84421] If the database reports a type that no package knows, the message contains its name.[^POS-42316]

## Prisma ORM refuses dates and `money` values in an ambiguous format

PostgreSQL prints dates in a style that can be set for each connection. Prisma ORM needs the ISO style, and the driver ensures it on every connection.[^POS-24468] If a value still arrives in another style, the codec refuses it.[^POS-32814] It would otherwise have to guess whether `03/04/2027` is in March or April.

Amounts of the type `money` are printed as the setting `lc_monetary` says, with a symbol and separators of a country. Here, the client doesn't change the setting, because some connection poolers refuse a connection that asks for it, whether or not the application uses `money`.[^POS-87923] The database has to print amounts as in `$1,234.56`. A read in another form fails, and the error says what has to be set.[^POS-18073] Under a setting whose currency doesn't have two digits after the point, an amount can even be stored wrongly when it is written, so the setting has to be right before the first write ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).

## The contract states the data type, although the codec implies it

The data type, such as `pg/numeric`, says how a value is stored, and the codec converts it for the application. Each codec belongs to one data type, so the contract could leave the data type out.[^POS-63389] It is there for two reasons. The storage hash covers the type of the column in this way.[^POS-56881] And a tool that has none of the packages can still read it. `contract emit` writes it, and the team never does.[^POS-84242] If the two don't match in a contract, for example because somebody has edited it, the commands of Prisma ORM refuse to load it.[^POS-17292]
