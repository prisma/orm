---
type: Subject Page
title: "Generated values"
description: "How the client generates a value that a query leaves out, such as an id or a time stamp: the attributes, the functions, the types for ids, how often a function runs, how the contract records it, and what is refused. For example: ten orders that one call creates get ten ids, but the same time. In which order the caller, the client and the database supply a value is on \"Types and values\"."
x-presents: [POS-52475, POS-55076]
x-belongs-to: /design/subjects/types-and-values.md
---

# Generated values

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

A generated value is one that the client makes for a field that a query has left out, before it sends the query. The model names a function for this, such as `uuid(7)`. In the contract, it becomes a *generator*, the part of the client that makes the value. The value then goes to the database like any that the application has given: the codec of the field converts it, and it is a parameter of the statement ([ADR 158](../../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md)).[^POS-71749]

[^POS-71749]: **POS-71749.** A value that the client generates must go to the database like any that the application has given: converted by the codec of the field, and as a parameter of the statement. *Scope:* Every generated value.

## `@onCreate` and `@onUpdate` name the function that generates a value

```prisma
model Article {
  id        Uuid     @id @onCreate(uuid(7))
  slug      String   @onCreate(nanoid(12))
  createdAt DateTime @default(now()) @onCreate(now())
  updatedAt DateTime @onCreate(now()) @onUpdate(now())
}
```

`@onCreate` generates a value for a new record, and `@onUpdate` for an update. On SQL databases, the functions are `now`, `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid`, and on MongoDB `now`.[^POS-13722] A package can add others.[^POS-44014] `@default` never names one of them for the client.[^POS-30401] `@default(now())` is the function of the database, and `@default(uuid())` is refused with a message that names `@onCreate(uuid())`. In Prisma 7, both looked alike, although one was run by the database and the other by the client[^ASM-990893] ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).

[^POS-13722]: **POS-13722.** On SQL databases, the client must be able to generate values with `now`, `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid`, and on MongoDB with `now`. *Scope:* `@onCreate` and `@onUpdate`. A package can add other functions. *Explained in:* [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)
[^POS-44014]: **POS-44014.** An extension may bring functions that generate a value in the client. *Scope:* Every extension, for example for the id of a new record.
[^POS-30401]: **POS-30401.** `@default` must never name a function that the client runs: a generated value is written with `@onCreate` or `@onUpdate`. *Scope:* Every contract source for Prisma 8. `@default(now())` is the function of the database, and `@default(uuid())` is refused with a message that names `@onCreate(uuid())`. *Explained in:* [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)
[^ASM-990893]: **ASM-990893.** In a schema for Prisma 7, a default that the database fills in looks like one that the client generates: both are written with `@default`.

A field can have `@default` and `@onCreate` together. Prisma ORM doesn't warn about it, because the team has written both.[^POS-97673] The client's value serves writes of the ORM client and the query builder, and the default all others, also raw SQL.[^POS-97673]

[^POS-97673]: **POS-97673.** A field may have `@default` and `@onCreate` together, and Prisma ORM must not warn about it. *Scope:* SQL databases. The client's value serves writes of the ORM client and the query builder, and the default all others, also raw SQL. *Explained in:* [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)

## The kind of value that `now()` generates depends on the field

Prisma ORM selects the generator by the function in the model and the *codec* of the field, the part that converts its values.[^POS-33319] The team doesn't choose it. So `now()` stands for several generators, one for each kind of value: a JavaScript `Date`, a `Temporal` value or text. If the column stores only some digits of a second, the time is rounded down to them, so that the client has the same value as the database.[^POS-22157]

[^POS-33319]: **POS-33319.** Prisma ORM must select the generator by the function in the model and the codec of the field, and the team doesn't choose it. *Scope:* Every generated value, so `now()` stands for several generators.
[^POS-22157]: **POS-22157.** A generated time must be rounded down to the digits that the column stores. *Scope:* `now()` for a column with a precision, so that the client has the same value as the database.

Which columns a function can fill is declared, and Prisma ORM never infers it by comparing types.[^POS-54444] One package declares the function with its arguments. Any package can then say which generator the function stands for with its own codecs.[^POS-98000] So whoever adds a type can make `now()` or `uuid()` work for it. If there is no generator for the codec, the attribute is refused when the contract is emitted ([ADR 169](../../../architecture%20docs/adrs/ADR%20169%20-%20Declared%20applicability%20for%20mutation%20default%20generators.md), [ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-32552] A list can't have a generated value.[^POS-93503]

[^POS-54444]: **POS-54444.** Which columns a generator function can fill must be declared for each codec, and never be inferred by comparing types. *Scope:* Every function that generates values.
[^POS-98000]: **POS-98000.** One package must declare a generator function with its arguments, and any package may then say which generator it stands for with its own codecs. *Scope:* Every function that generates values, so whoever adds a type can make `now()` or `uuid()` work for it. *Explained in:* [Writing an extension](../extensions/writing-an-extension.md#you-name-the-types-for-which-your-function-generates-values)
[^POS-32552]: **POS-32552.** `contract emit` must refuse `@onCreate` or `@onUpdate` with a function for which no package names a generator for the codec of the field. *Scope:* Every contract source.
[^POS-93503]: **POS-93503.** Prisma ORM must refuse `@onCreate` and `@onUpdate` on a list. *Scope:* Every contract source, also if a type alias brings the attribute. A field that can be `null` may have them.

## Each kind of generated id has a type alias, such as `Ulid`

`Ulid` stands for `Char(26)`, the column type for an id that `ulid()` generates. An id in text form has a fixed length, and nobody should have to know it. There are also `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`:[^POS-91075]

[^POS-91075]: **POS-91075.** Each kind of generated id in text form must have a type alias that stands for a column of the right length, such as `Ulid` for `Char(26)`. *Scope:* SQL databases: `Ulid`, `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`. On SQLite, MySQL and MariaDB, the names begin with `sql.`. *Explained in:* [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)

```prisma
model Author {
  id    Ulid @id @onCreate(ulid())
  books Book[]
}

model Book {
  id       Ulid   @id @onCreate(ulid())
  authorId Ulid
  author   Author @relation(fields: [authorId], references: [id])
}
```

Such a name is an *alias*, a short name for a type with its arguments. The alias of an id never generates a value.[^POS-82125] `authorId` shows why: it needs the same column as the id of the author, but copies the value and must not get a new one. A foreign key into the tables of an extension also needs a type that fits the column to which it refers. Whoever writes the model has to choose it, because Prisma ORM doesn't adapt the type.[^POS-72454] On SQLite, MySQL and MariaDB, the names begin with `sql.`, as in `sql.Ulid`.[^POS-91075]

[^POS-82125]: **POS-82125.** The type alias of a generated id must never generate a value. *Scope:* `Ulid`, `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`, because a field that refers to such an id needs the same column but must not get a new value. Other aliases, such as `temporal.CreatedAt`, can generate one.
[^POS-72454]: **POS-72454.** A field that refers to a column of an extension needs a type that fits this column: Prisma ORM doesn't adapt the field's type. *Scope:* Foreign keys to tables of an extension. Whoever writes the model is responsible for it. *Explained in:* [Extensions](../extensions.md#an-extension-with-its-own-tables-brings-a-contract-and-migrations-for-them)

`contract emit` refuses a field whose generated id is longer than its column, as with `uuid()` on a `Ulid`.[^POS-16951] SQLite is the exception, because it stores longer values as well. A longer column is accepted, but it is wrong in another way: PostgreSQL fills up a `char` column with spaces[^ASM-303391], so the stored id isn't the one that the client has generated ([ADR 310](../../../architecture%20docs/adrs/ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)).

[^POS-16951]: **POS-16951.** `contract emit` must refuse a field whose generated id is longer than its column. *Scope:* SQL databases except SQLite, which stores longer values as well. A longer column is accepted, but on PostgreSQL a `char` column then doesn't store the id as it was generated (ASM-303391).
[^ASM-303391]: **ASM-303391.** PostgreSQL fills up a value in a `char` column with spaces, so an id that is shorter than its column isn't stored as it was generated.

**On PostgreSQL, the type `Uuid` is better for a UUID than text:** it takes less space, and the database refuses what isn't a UUID.[^POS-88338] With `uuid(7)`, new ids are also added at the end of the index ([ADR 310](../../../architecture%20docs/adrs/ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)).

[^POS-88338]: **POS-88338.** On PostgreSQL, a UUID should be stored in a column of the type `Uuid`, and not as text. *Scope:* PostgreSQL. A `Uuid` takes less space, and the database refuses what isn't a UUID. With `uuid(7)`, new ids are also added at the end of the index. *Explained in:* [Choosing a type](choosing-a-type.md#string-has-no-maximum-length-on-postgresql)

Other aliases do generate a value, such as `temporal.CreatedAt` and `temporal.UpdatedAt`.[^POS-83313] They stand for a `DateTime` with `now()` on creation, or on creation and on each update. The team can define aliases of its own in a `types` block, and add `@default`, `@onCreate` or `@onUpdate` to them, but never `@id` or `@unique`, which say something about the model and not about a type.[^POS-29265] The contract doesn't contain the alias: each column has the type and the attributes itself ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-18404]

[^POS-83313]: **POS-83313.** `temporal.CreatedAt` must stand for a `DateTime` with `now()` on creation, and `temporal.UpdatedAt` for one with `now()` on creation and on each update. *Scope:* Every database that has these aliases.
[^POS-29265]: **POS-29265.** A team may define type aliases of its own and add `@default`, `@onCreate` or `@onUpdate` to them, but never `@id` or `@unique`. *Scope:* The `types` block of a Prisma schema, because an id and a unique key say something about the model and not about a type.
[^POS-18404]: **POS-18404.** An alias for a column type must not appear in `contract.json`: each column has the type itself. *Scope:* Every alias, also one from a `types` block of a Prisma schema. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#a-table-is-named-after-its-model-unless-you-map-it), [Prisma Schema Language](../data-contract/prisma-schema-language.md#a-column-type-can-have-arguments-and-an-alias)

## Records of one call get different ids, but the same time

Ids are generated for each record, and a time only once for a call. If one call creates ten articles, each gets an id of its own.[^POS-52475] `now()` runs once, and all ten get the same time, in this model also in `createdAt` and `updatedAt`. A third kind is possible, one value for all fields of a record, such as a number that connects them. Whoever writes a generator says which kind it is ([ADR 256](../../../architecture%20docs/adrs/ADR%20256%20-%20Mutation-default%20generators%20are%20a%20framework%20runtime%20concern.md)).[^POS-52475]

[^POS-52475]: **POS-52475.** A generator must say how often it runs: once for each field, once for all fields of a record, or once for a whole call. *Scope:* Every generator. One for ids gives each record its own, and `now()` gives all records of one call the same time.

## A generator runs only for fields that you leave out

A value that the caller gives is never replaced, and `null` is a value as well.[^POS-55076] In the ORM client, `undefined` counts as left out, because the client removes such fields first. In an insert of the query builder, the field counts as given.[^POS-55076]

[^POS-55076]: **POS-55076.** A generator must run only for a field that the caller has left out. *Scope:* Writes of the ORM client on every database, and of the query builder on SQL databases. `null` is a value that the caller has given. In the ORM client, `undefined` counts as left out. In an insert of the query builder, a field with `undefined` counts as given, so no generator runs.

An update in which no field is set runs no generator.[^POS-71145] `updatedAt` therefore doesn't change if nothing else does.

[^POS-71145]: **POS-71145.** An update in which the caller sets no field must run no generator. *Scope:* Every update, so `updatedAt` doesn't change if nothing else does.

## The client doesn't start if a generator is missing

The contract stores the name of the generator in the section `execution`, together with parameters if it has any.[^POS-22880] The function `uuid(7)` has become the generator `uuidv7`, so nothing is left of the `7`:

[^POS-22880]: **POS-22880.** A default that the client makes must stand in the section `execution`, with the field, the name of the generator, and its parameters if it has any. *Scope:* Every such value. For example, `@onCreate(nanoid(12))` keeps the length as a parameter, and `@onCreate(uuid(7))` becomes the generator `uuidv7`, without parameters. *Explained in:* [Glossary](../../glossary.md#generator), [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-separate-sections-for-models-storage-and-capabilities), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)

```json
{
  "ref": { "namespace": "public", "entry": "Article", "field": "id" },
  "onCreate": { "kind": "generator", "id": "uuidv7" }
}
```

The contract contains no code, so any tool can read it.[^POS-84006] The generator itself comes from the support for the database or from an extension. If one is missing, creating the client fails, and the error lists all that are missing, with their fields.[^POS-28896] Otherwise the application would start, and fail only when somebody writes a record.

[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Scope:* Every contract. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: The contract is data, and contains no code](../data-contract.md#the-contract-is-data-and-contains-no-code), [Data contract: The client reads the contract at run time, without generated code](../data-contract.md#the-client-reads-the-contract-at-run-time-without-generated-code), [Emitting the contract](../data-contract/emitting.md#a-contract-source-in-typescript-must-always-give-the-same-contract), [Migrations](../migrations.md#a-contract-lists-what-the-database-must-have), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)
[^POS-28896]: **POS-28896.** If a generator that the contract names is missing, creating the client must fail, with an error that lists all that are missing and their fields. *Scope:* Every client.

A changed generator needs no migration and no new signature.[^POS-69525] It says nothing that the database has to satisfy, so the section has a hash of its own, and migrations and signatures go by other hashes. Existing records keep the ids that they have ([ADR 158](../../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md), [ADR 256](../../../architecture%20docs/adrs/ADR%20256%20-%20Mutation-default%20generators%20are%20a%20framework%20runtime%20concern.md)).

[^POS-69525]: **POS-69525.** A changed generator must need neither a migration nor a new signature. *Scope:* Every generated value, because it stands in the section `execution`, which has a hash of its own. Existing records keep their values. *Explained in:* [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)

## Prisma ORM generates values in the same way for every database

Prisma ORM fills in generated values in one place, which all databases share.[^POS-12276] If each had code of its own for this, they would soon differ, for example in what `undefined` means. On MongoDB, `@default` is refused, because that database has no default values for fields.[^POS-67151] There, `@onCreate` is what the team uses instead ([MongoDB](../databases/mongodb.md#mongodb-enforces-no-references-and-fills-in-no-default-values)). Only in the schema of a Prisma 6 project are two defaults accepted: `@default(now())` is read as `@onCreate(now())`, and `@default(auto())` on an ObjectId id is left out, because MongoDB fills in such an id.[^POS-67151]

[^POS-12276]: **POS-12276.** Prisma ORM must fill in generated values in one place, which all databases share. *Scope:* Every family and every target.
[^POS-67151]: **POS-67151.** Prisma ORM must refuse `@default` on MongoDB, and the message must name a value that the ORM client generates, such as `@onCreate(now())`. *Scope:* Every contract source for Prisma 8 on MongoDB, because the database fills in no default values. In the schema of a Prisma 6 project, `@default(now())` is read as a time that the ORM client generates on creation, `@default(auto())` on an ObjectId id is accepted and left out, because MongoDB fills in such an id, and other defaults are refused. *Explained in:* [MongoDB](../databases/mongodb.md#mongodb-enforces-no-references-and-fills-in-no-default-values), [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)
