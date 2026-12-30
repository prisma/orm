---
type: Subject Page
title: "Enums and structured data"
description: "How an enum is written, what the contract contains for it and which types its values can have, how MySQL, MariaDB and MongoDB enforce it, what happens with native enum types of PostgreSQL, and how value objects, fields of several types and JSON with a schema are stored and checked. For example: an enum restricts a column of an ordinary type, and is no type itself. Why PostgreSQL gets a check constraint is on \"Types and values\"."
x-presents: [POS-89276]
x-belongs-to: /design/subjects/types-and-values.md
---

# Enums and structured data

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

The examples come from the shop on [Types and values](../types-and-values.md), whose orders have a `status` and an `address`.

## An enum isn't a type, but restricts a column's values

A value of an enum has a name in the application and a value in the database. They can differ:[^POS-65538]

```prisma
enum Priority {
  @@type("pg/int4@1")
  Low    = 0
  High   = 1
  Urgent = 2
}
```

Without `= …`, the name is also the value. `@@type` names the codec by which the values are converted.[^POS-12848] Without it, text gives a text column and integers give an integer column. For anything else, the team has to name the codec.

So an enum isn't a type beside the others. The column has an ordinary type, here `int4`, and the enum allows only some of its values.[^POS-89276] The parts of Prisma ORM that work with columns and their codecs therefore need no special case for it ([ADR 157](../../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md)).

The values are written like defaults: `0.5` for a decimal number, a date with its tag.[^POS-26571] Not every type is suitable. An enum has to find out whether a value is one of its own, so the values must be comparable, and the check in the database has to be able to list them. A type for which this doesn't work, such as `json`, `jsonb` or `bytea`, is refused, and the message says what to use instead ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-16655]

## The contract has an enum's names and values in `domain`, and only its values in `storage`

The section `domain` has the names and the values.[^POS-34418] `db.enums` and the types for TypeScript come from there. The section `storage` has only the list of values, the *value set*, and each column with this enum refers to it. The storage never refers to the domain, so a migration can be planned from the storage alone.[^POS-85625] The team writes the enum once, and `contract emit` makes both from it.[^POS-58892]

`db.enums.public.Priority` has the values in their order, and can say whether a value belongs to the enum and which name it has.[^POS-92972] The values are those that a query returns: for a `BigInt`, `1n`, and not the text `"1"` that stands in the contract.[^POS-92972]

## Enums are enforced by a check on PostgreSQL, a column type on MySQL, and a validator on MongoDB

On PostgreSQL, the check constraint refuses other values, in the tables that Prisma ORM manages.[^POS-41467] A query doesn't check them again.[^POS-94266] In most cases, TypeScript also reports a wrong value while the code is written.[^POS-67126] It can't do this for a type that keeps how a value was written, such as a decimal that is read as text.

MySQL and MariaDB have a column type `enum('open','paid','shipped')`. Prisma ORM uses it there, and adds no check.[^POS-66776] Existing databases already have such columns, and can be taken over unchanged. These servers refuse a wrong value only in their strict mode, which is on by default. Otherwise they store an empty text and only warn, and Prisma ORM doesn't change this setting.[^POS-27144]

On MongoDB, the *validator* of the collection, a rule by which MongoDB checks documents, contains the values.[^POS-89680] The ORM client also checks each value before it writes it.[^POS-98653] A validator can't list values of every type, for example no dates, so an enum of such a type is refused in a collection that Prisma ORM manages.[^POS-67936]

## Native PostgreSQL enums can be used, but `migration plan` only adds values to them

Some databases already have enum types of PostgreSQL, objects of their own beside the tables, as Supabase does. The contract describes such a type with the block `native_enum`, and a field that uses it has the type `pg.enum(...)`:[^POS-93819]

```prisma
native_enum TicketStatus {
  open   = "open"
  closed = "closed"
  @@map("ticket_status")
}

model Ticket {
  id     Int @id
  status pg.enum(TicketStatus)
}
```

The database type enforces the values, so there is no check.[^POS-39255] `migration plan` can append a value, because this is the one change that PostgreSQL makes without rewriting the table.[^POS-18997] To rename, remove or reorder values, the team writes the migration by hand.[^POS-18997] To remove or reorder them, PostgreSQL has to build a new type and rewrite every row. Migrations have to take effect as a whole or not at all, and a new value can't be used in the transaction that adds it. This is why an `enum` in the contract gets a check instead ([ADR 286](../../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md)).

`db.nativeEnums` lists the values of these types.[^POS-44702] Each member has its value as its name there.

## On PostgreSQL, a value object is a `jsonb` column with a check constraint

`address` is a `jsonb` column on PostgreSQL, and a document inside the document of the order on MongoDB.[^POS-60882] The value object has no codec of its own, because it isn't a single value.[^POS-43035] Each of its fields has one, or is a value object again.

In a table that Prisma ORM manages, the check constraint on PostgreSQL has these conditions:[^POS-43202]

- Each required field has to be there. A field that can be `null` may be missing.[^POS-79775]
- No other field may be there.
- Each value has to have the JSON type that its codec writes.[^POS-43202] A decimal, for example, is a text in JSON.
- A field with an enum may only have one of its values.[^POS-14737]

The names of the fields stand in every row. So the contract has the value object in the section `storage`, and if a field is renamed, `migration plan` sees it as it sees a renamed column.[^POS-31465] On PostgreSQL, the migration also replaces the check.[^POS-15909] PostgreSQL then locks the table and reads every row, which can take long for a large one ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).

A value object can contain itself, such as an entry of a menu with a list of further entries.[^POS-81312] The database can't check this to any depth. It checks the entry in full, and below the point where the same type begins again, it accepts any object.[^POS-43202]

On MongoDB, a query can use a field inside a value object, with the same operators as any other field of its type.[^POS-81610] TypeScript checks the path to it, unless the query uses `rawPath` for a field that the contract doesn't know ([ADR 180](../../../architecture%20docs/adrs/ADR%20180%20-%20Dot-path%20field%20accessor.md)).[^POS-12453]

## A field can be a union of several types

Sometimes a field contains a number in one record and a text in another, above all in documents that have grown over the years. The contract can say so with a *union*, a list of types and value objects from which each value has one.[^POS-71083] TypeScript shows `number | string`.[^POS-74417] Without this, such a field could only be described as JSON.

If the possible values share fields and one field says which kind it is, a value object with variants describes them better. TypeScript then knows from this field which others there are ([ADR 179](../../../architecture%20docs/adrs/ADR%20179%20-%20Union%20field%20types.md)).

## The arktype extension checks JSON against a schema on each read

With arktype, a library for TypeScript, a team can describe what a value has to look like, and check values against this description, the schema. An extension of Prisma ORM brings a type for columns that have such a schema. It stores the values as `jsonb`, and TypeScript gets the type from the schema in an emitted contract. The extension checks a value when it is read, and not when it is written.[^POS-86876] TypeScript reports a wrong value in the code. If the application gets around this, for example with data of the type `any`, the row is stored all the same. The call that has written it then fails, because it reads the row back, and so does every later read. A column with a schema can be written only in a TypeScript contract, because a Prisma schema can't contain the schema of arktype.[^POS-33278]

This isn't a part of the PostgreSQL target.[^POS-32609] Each library has its own way to write down a schema, and only an extension for the library can do this without losing anything ([ADR 208](../../../architecture%20docs/adrs/ADR%20208%20-%20Higher-order%20codecs%20for%20parameterized%20types.md)).
