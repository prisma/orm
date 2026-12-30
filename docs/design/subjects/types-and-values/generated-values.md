---
type: Subject Page
title: "Generated values"
description: "How the client generates a value that a query leaves out, such as an id or a time stamp: the attributes, the functions, the types for ids, how often a function runs, how the contract records it, and what is refused. For example: ten orders that one call creates get ten ids, but the same time. In which order the caller, the client and the database supply a value is on \"Types and values\"."
x-presents: [POS-52475, POS-55076]
x-belongs-to: /design/subjects/types-and-values.md
---

# Generated values

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

If a query leaves out a field, the client can generate its value before it sends the query. The model names a function for this, such as `uuid(7)`. In the contract, it becomes a *generator*, the part of the client that makes the value. The value then goes to the database like any that the application has given: the codec of the field converts it, and it is a parameter of the statement ([ADR 158](../../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md)).[^POS-71749]

## `@onCreate` and `@onUpdate` name the function that generates a value

```prisma
model Article {
  id        Uuid     @id @onCreate(uuid(7))
  slug      String   @onCreate(nanoid(12))
  createdAt DateTime @default(now()) @onCreate(now())
  updatedAt DateTime @onCreate(now()) @onUpdate(now())
}
```

On SQL databases, the functions are `now`, `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid`, and on MongoDB `now`.[^POS-13722] A package can add others.[^POS-44014] `@default` never names one of them for the client.[^POS-30401] `@default(now())` is the function of the database, and `@default(uuid())` is refused with a message that names `@onCreate(uuid())`. In Prisma 7, both looked alike, although one was run by the database and the other by the client ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).

A field can have `@default` and `@onCreate` together. Prisma ORM doesn't warn about it, because the team has written both.[^POS-97673] The client's value serves writes through Prisma ORM, and the default all others.

## The codec of a field decides which kind of value `now()` generates

The team doesn't choose this. A field has a *codec*, the part that converts its values, and Prisma ORM selects the generator by the function in the model and this codec.[^POS-33319] So `now()` stands for several generators, one for each kind of value. If the column stores only some digits of a second, the time is rounded down to them, so that the client has the same value as the database.[^POS-22157]

Which columns a function can fill is declared, and Prisma ORM never infers it by comparing types.[^POS-54444] One package declares the function with its arguments. Any package can then say which generator the function stands for with its own codecs.[^POS-98000] So whoever adds a type can make `now()` or `uuid()` work for it. If there is no generator for the codec, the attribute is refused when the contract is emitted ([ADR 169](../../../architecture%20docs/adrs/ADR%20169%20-%20Declared%20applicability%20for%20mutation%20default%20generators.md), [ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-32552]

## Each kind of generated id has a type alias, such as `Ulid`

An id in text form has a fixed length, and nobody should have to know it. So `Ulid` stands for `Char(26)`, and there are `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`:[^POS-91075]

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

Such a name is an *alias*, a short name for a type with its arguments. It never generates a value.[^POS-82125] `authorId` shows why: it needs the same column as the id of the author, but copies the value and must not get a new one. A foreign key into the tables of an extension also needs the type of the column to which it refers: PostgreSQL refuses it if the types differ, and Prisma ORM doesn't adapt them.[^POS-72454] On SQLite and MySQL, the names begin with `sql.`, as in `sql.Ulid`.[^POS-91075]

If an id is longer than its column, `contract emit` refuses the field, as with `uuid()` on a `Ulid`.[^POS-16951] SQLite is the exception, because it stores longer values as well. A longer column is accepted, but it is wrong in another way: PostgreSQL fills up a `char` column with spaces, so the stored id isn't the one that the client has generated. On PostgreSQL, the type `Uuid` is better for a UUID than text: it takes less space, and the database refuses what isn't a UUID.[^POS-88338] With `uuid(7)`, new ids are also added at the end of the index ([ADR 310](../../../architecture%20docs/adrs/ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)).

`temporal.CreatedAt` and `temporal.UpdatedAt` are aliases as well.[^POS-83313] They stand for a `DateTime` with `now()` on creation, or on creation and on each update. The team can define aliases of its own in a `types` block, and add `@default`, `@onCreate` or `@onUpdate` to them, but never `@id` or `@unique`, which say something about the model and not about a type.[^POS-29265] The contract doesn't contain the alias: each column has the type and the attributes itself ([ADR 275](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).[^POS-18404]

## Each record gets its own id, but all records of one call get the same time

If one call creates ten articles, each gets an id of its own.[^POS-52475] `now()` runs once, and all ten get the same time, in this model also in `createdAt` and `updatedAt`.[^POS-52475] A third kind is possible, one value for all fields of a record, such as a number that connects them. Whoever writes a generator says which kind it is ([ADR 256](../../../architecture%20docs/adrs/ADR%20256%20-%20Mutation-default%20generators%20are%20a%20framework%20runtime%20concern.md)).[^POS-52475]

## A generator runs only for a field that the caller has left out

A value that the caller gives is never replaced, and `null` is a value as well.[^POS-55076] `undefined` counts as left out, because the ORM client removes such fields first.[^POS-55076]

An update in which no field is set runs no generator.[^POS-71145] `updatedAt` therefore doesn't change if nothing else does.

## The contract names the generator, and the client refuses to start without it

The contract stores the name of the generator in the section `execution`, together with parameters if it has any.[^POS-22880] The function `uuid(7)` has become the generator `uuidv7`, so nothing is left of the `7`:

```json
{
  "ref": { "namespace": "public", "entry": "Article", "field": "id" },
  "onCreate": { "kind": "generator", "id": "uuidv7" }
}
```

It contains no code, so any tool can read it.[^POS-84006] The generator itself comes from the support for the database or from an extension. If one is missing, creating the client fails, and the error lists all that are missing, with their fields.[^POS-28896] Otherwise the application would start, and fail only when somebody writes a record.

A generator says nothing that the database has to satisfy, so the section has a hash of its own. Migrations and signatures go by other hashes, so neither is needed when the team changes a generator.[^POS-69525] Existing records keep the ids that they have ([ADR 158](../../../architecture%20docs/adrs/ADR%20158%20-%20Execution%20mutation%20defaults.md), [ADR 256](../../../architecture%20docs/adrs/ADR%20256%20-%20Mutation-default%20generators%20are%20a%20framework%20runtime%20concern.md)).

## Prisma ORM generates values in the same way for every database

Prisma ORM fills in generated values in one place, which all databases share.[^POS-12276] If each had code of its own for this, they would soon differ, for example in what `undefined` means. On MongoDB, `@default` is refused, because that database has no default values for fields.[^POS-67151] There, `@onCreate` is what the team uses instead ([MongoDB](../databases/mongodb.md#mongodb-enforces-no-references-and-fills-in-no-default-values)).
