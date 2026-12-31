---
type: Subject Page
title: "Enums, lists and structured data"
description: "How an enum is written, which elements a list can have, what the contract contains for it and which types its values can have, how MySQL, MariaDB and MongoDB enforce it, what happens with native enum types of PostgreSQL, and how value objects, fields of several types and JSON with a schema are stored and checked. For example: an enum restricts a column of an ordinary type, and is no type itself. Why PostgreSQL gets a check constraint is on \"Types and values\"."
x-presents: [POS-89276]
x-belongs-to: /design/subjects/types-and-values.md
---

# Enums, lists and structured data

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

An enum, a list or a value object says in the contract which values a field can have: the three values of a status, the parts of an address, or that no element of a list is `null`. TypeScript shows the application the same, and in most cases reports a wrong value while the code is written.[^POS-67126] What refuses one that comes in all the same depends on the kind of value and on the database:

[^POS-67126]: **POS-67126.** TypeScript must report a value that isn't one of an enum's while the code is written. *Scope:* Every enum, except those of a type that keeps how a value was written, such as a decimal that is read as text. *Explained in:* [Choosing a type](choosing-a-type.md#a-field-with-a-few-fixed-values-is-an-enum)

| The field is | Other values are refused by |
| --- | --- |
| an enum | on PostgreSQL a check constraint[^POS-41467]; on MySQL and MariaDB the type of the column, if the values are text[^POS-66776]; on MongoDB a validator[^POS-89680] |
| a native enum type of PostgreSQL | this type[^POS-39255] |
| a list whose elements can't be `null` | on PostgreSQL a check constraint[^POS-68294]; on MongoDB the validator |
| a value object | on PostgreSQL a check constraint[^POS-43202]; on MongoDB the validator[^POS-28549] |
| JSON with a schema of the library arktype | the extension for arktype, only when the value is read[^POS-86876] |

[^POS-41467]: **POS-41467.** On PostgreSQL, a check constraint must enforce an enum. *Scope:* Enums that are written with `enum` in a contract source for Prisma 8, in the tables that Prisma ORM manages in full. A native enum type enforces its values itself, and an `enum` in a Prisma 7 schema is one. *Explained in:* [Glossary](../../glossary.md#enum), [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum), [Choosing a type](choosing-a-type.md#a-field-with-a-few-fixed-values-is-an-enum)
[^POS-66776]: **POS-66776.** On MySQL and MariaDB, Prisma ORM must use the column type `enum(…)` for an enum whose values are text, unless `@@type` names another codec, and add no check. *Scope:* Every enum on these databases. An enum with integers has an `int` column, unless `@@type` names another codec, and also no check.
[^POS-89680]: **POS-89680.** On MongoDB, the validator of a collection must contain the values of an enum. *Scope:* Collections that Prisma ORM manages. A contract from the schema of a Prisma 6 project has no validators. *Explained in:* [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)
[^POS-39255]: **POS-39255.** Prisma ORM must add no check constraint for the values of a native enum type, because the database type enforces them. *Scope:* PostgreSQL. A list whose elements must not be `NULL` still has the check for that, in tables that Prisma ORM manages.
[^POS-68294]: **POS-68294.** Prisma ORM must add a check constraint for a list whose elements must not be `NULL`. *Scope:* Array columns on PostgreSQL, in tables with the control policy `managed`. There is no option to leave it out. A list of value objects is a `jsonb` column and has the check for value objects instead.
[^POS-43202]: **POS-43202.** On PostgreSQL, a check constraint must ensure that a value object has all its required fields, no field that it doesn't declare, and only values of the right JSON type. *Scope:* Tables that Prisma ORM manages. A field that can be `null` may be missing or be `null`. Below the point where a value object contains itself, any object is accepted. *Explained in:* [Data contract: Prisma ORM refuses queries and migrations planned for a different contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Data contract: If the storage hash stays the same, no table has to change](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [Types and values](../types-and-values.md#use-a-value-object-if-you-know-the-fields-and-otherwise-json)
[^POS-28549]: **POS-28549.** Prisma ORM must derive a validator from the contract for each collection that it manages, and migrations must keep it up to date. *Scope:* Collections on MongoDB whose control policy is `managed`, so that programs without Prisma ORM are checked, too. A contract that is read from a Prisma 6 schema gets none. If a field of a collection that gets one has a stored name by which Extended JSON marks a BSON value, such as `$date`, `migration plan`, `db init` and `db update` stop with an error when they would have to write the validator (POS-11782). *Explained in:* [MongoDB](../databases/mongodb.md#mongodb-validates-documents-with-a-validator-derived-from-the-contract), [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)
[^POS-86876]: **POS-86876.** The extension for arktype must check a value against its schema when it is read, and not when it is written. *Scope:* Columns with a schema on PostgreSQL. TypeScript reports a wrong value in the code. If the application gets around this, the row is stored, and the call that has written it and every later read fail.

Prisma ORM adds the checks and the validator to the tables and collections that it manages.[^POS-53769] On SQLite, nothing enforces an enum.[^POS-94266] The examples come from the shop on [Types and values](../types-and-values.md), whose orders have a `status` and an `address`.

[^POS-53769]: **POS-53769.** Prisma ORM must add no check for an enum to a table whose schema it doesn't manage, or that it only creates. *Scope:* PostgreSQL, for tables with another control policy than `managed`.
[^POS-94266]: **POS-94266.** A query on a SQL database must not check whether a value belongs to an enum. *Scope:* Every SQL database. Only the database can enforce the enum. Nothing does so on SQLite, for an enum of integers on MySQL and MariaDB, and for an `enum` on PostgreSQL in a table that Prisma ORM doesn't manage in full. The ORM client for MongoDB checks each value before it writes it. *Explained in:* [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum), [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)

## Each enum value can have its own name in your application

An enum lists the only values that a field may have. The name that the application uses for a value can differ from the value in the database:[^POS-65538]

[^POS-65538]: **POS-65538.** A value of an enum must have a name in the application and a value in the database, which may differ. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project. Without a value of its own, the name is the value. In a native enum type, also one from a Prisma 7 schema, each value has itself as its name.

```prisma
enum Priority {
  @@type("pg/int4@1")
  Low    = 0
  High   = 1
  Urgent = 2
}
```

The name is also the value if the enum has no `= …`. `@@type` names the codec by which the values are converted.[^POS-12848] Without it, text gives a text column and integers give an integer column. For anything else, the team has to name the codec.

[^POS-12848]: **POS-12848.** If the values of an enum are neither text nor integers, the team must name the codec with `@@type`. *Scope:* Every enum in a Prisma schema for Prisma 8. Without it, integers give an integer column, and text gives a text column, or on MySQL and MariaDB a column of the type `enum(…)`.

An enum isn't a type beside the others. The column has an ordinary type, here `int4`, and the enum allows only some of its values.[^POS-89276] The parts of Prisma ORM that work with columns and their codecs therefore need no special case for it ([ADR 157](../../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md)).

[^POS-89276]: **POS-89276.** An enum must be no type of its own, but restrict the values of a column with an ordinary type. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project, so the code that works with columns and codecs needs no special case. On MySQL and MariaDB, the column of an enum with text as its values has the database's own type `enum`. In a Prisma 7 schema, `enum` describes a native enum type of PostgreSQL. *Explained in:* [Glossary](../../glossary.md#enum), [Choosing a type](choosing-a-type.md#a-field-with-a-few-fixed-values-is-an-enum)

The values are written like defaults: `0.5` for a decimal number, a date with its tag.[^POS-26571] Not every type is suitable. An enum has to find out whether a value is one of its own, so the values must be comparable, and the check in the database has to be able to list them. A type for which this doesn't work, such as `json`, `jsonb` or `bytea`, is refused, and the message says what to use instead ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-16655]

[^POS-26571]: **POS-26571.** All values that are written out in a Prisma schema must follow one rule: the text gets a data type, and the type that receives the value takes or refuses it. *Scope:* Defaults, values of enums, values in `@@base`, and arguments of types and built-in functions. A function of an extension may check its arguments in another way. A call such as `now()`, the name of an enum's value, and the names after `storage` and `as` in a convenience type need no type. *Explained in:* [How a default is written and stored](values-in-the-contract.md#how-a-default-is-written-and-stored)
[^POS-16655]: **POS-16655.** Prisma ORM must refuse an enum of a type whose values can't be compared or can't be listed in a check, and say what to use instead. *Scope:* Every contract source. A type whose codec can't be used for enums is refused in every table, such as `json`, `jsonb`, `bytea` and pgvector's `vector` on PostgreSQL. Other types whose values can't be listed, such as `boolean`, are refused on PostgreSQL only in the tables that Prisma ORM manages, because only these get a check.

## The contract stores an enum's names only in `domain`

The section `domain` has the names and the values of an enum.[^POS-34418] `db.enums` and the types for TypeScript come from there.[^POS-92972] The section `storage` has only the list of values, the *value set*, and each column with this enum refers to it. The storage never refers to the domain, so a migration can be planned from the storage alone.[^POS-85625] The team writes the enum once, and `contract emit` makes both from it.[^POS-58892]

[^POS-34418]: **POS-34418.** The contract must have the names and values of an enum in the section `domain`, and only the list of its values in `storage`. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project. A native enum type of PostgreSQL stands only in `storage`, also one that a Prisma 7 schema writes with `enum`. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-separate-sections-for-models-storage-and-capabilities)
[^POS-92972]: **POS-92972.** `db.enums` must have the values of each enum at run time, in their order, as a query returns them, and say whether a value belongs to the enum and which name it has. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project, for example `1n` for a `BigInt`. Native enum types of PostgreSQL are in `db.nativeEnums`, also those that a Prisma 7 schema writes with `enum`. *Explained in:* [Types and values](../types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum)
[^POS-85625]: **POS-85625.** Entries in `domain` may refer to `storage`, but never the reverse. *Scope:* Every contract, so that a migration can work with `storage` alone. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#each-entry-is-found-by-section-namespace-kind-and-name)
[^POS-58892]: **POS-58892.** A fact that readers of `domain` and of `storage` both need must stand in both sections, and `contract emit` must write both from one source. *Scope:* For example whether a field can be missing. The exceptions are the definitions of a value object and of an enum type of PostgreSQL, which stand only in `storage`. *Explained in:* [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored)

`db.enums.public.Priority` has the values in their order, and can say whether a value belongs to the enum and which name it has.[^POS-92972] The values are those that a query returns: for a `BigInt`, `1n`, and not the text `"1"` that stands in the contract.[^POS-92972]

## Most databases enforce the values of an enum

PostgreSQL refuses other values by a check constraint, MySQL and MariaDB by the type of the column[^POS-66776], and MongoDB by a validator.[^POS-89680] In the database, nothing refuses them on SQLite, for an enum of integers on MySQL and MariaDB, in a PostgreSQL table that Prisma ORM doesn't manage in full, or in a collection that it doesn't manage.[^POS-41467] On PostgreSQL, a query doesn't check the values again.[^POS-94266] In most cases, TypeScript also reports a wrong value while the code is written.[^POS-67126] It can't do this for a type that keeps how a value was written, such as a decimal that is read as text.

On PostgreSQL, Prisma ORM adds no check to a table of which the contract says that Prisma ORM doesn't manage its schema, or only creates it ([The contents of `contract.json`](../data-contract/contract-json.md)).[^POS-53769] All other tables there get it, and there is no option to leave it out, because TypeScript would then promise something that the database doesn't enforce.[^POS-15771] A field that has to accept other values isn't typed by the enum ([ADR 244](../../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md)).

[^POS-15771]: **POS-15771.** There must be no option to leave out the check of an enum in a table that Prisma ORM manages. *Scope:* PostgreSQL. A field that has to accept other values isn't typed by the enum.

For an `enum` in the contract, Prisma ORM doesn't use PostgreSQL's own enum types, because they are hard to change.[^POS-43290] A value can't be removed from such a type without building it anew, and a new value can't be used in the same transaction that adds it.[^ASM-111515] With a check constraint, adding or removing a value is an ordinary change to the table.[^POS-152354] Enum types that a database already has, such as those of Supabase, can still be used ([ADR 286](../../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md)).[^POS-93819]

[^POS-43290]: **POS-43290.** Prisma ORM must not use a native enum type of PostgreSQL for an `enum` in the contract. *Scope:* PostgreSQL, for a contract source for Prisma 8, because such a type is hard to change. An `enum` in a Prisma 7 schema describes the native enum type that Prisma 7 has created.
[^ASM-111515]: **ASM-111515.** In a native enum type of PostgreSQL, a value can't be removed without building the type anew, and a new value can't be used in the transaction that adds it.
[^POS-152354]: **POS-152354.** A team must be able to add or remove a value of an enum later with an ordinary change to the table. *Scope:* Every enum that is written with `enum` in a contract source for Prisma 8 on a SQL database. To the values of a native enum type of PostgreSQL, a planned migration can only append one (POS-18997). *Explained in:* [Choosing a type](choosing-a-type.md#a-field-with-a-few-fixed-values-is-an-enum)
[^POS-93819]: **POS-93819.** A contract may use a native enum type that a PostgreSQL database already has. *Scope:* PostgreSQL, with the block `native_enum` and the type `pg.enum(…)`.

On MySQL and MariaDB, an enum whose values are text gets the column type `enum('open','paid','shipped')`, unless `@@type` names another codec, and the database refuses other values. An enum of integers gets an `int` column. Prisma ORM adds no check there, so nothing in the database enforces such an enum.[^POS-66776] Existing databases already have columns of the type `enum(…)`, and can be used unchanged.[^POS-564264] In such a column, these servers refuse a wrong value only in their strict mode, which is on by default. Otherwise they store an empty text and only warn, and Prisma ORM doesn't change this setting.[^POS-27144]

[^POS-564264]: **POS-564264.** A team must be able to use the columns of the type `enum(…)` that its MySQL or MariaDB database already has without changing them. *Scope:* Every existing column of this type. Prisma ORM uses the same type for an enum whose values are text (POS-66776).
[^POS-27144]: **POS-27144.** Prisma ORM must not change the strict mode of MySQL and MariaDB, without which they store an empty text for a wrong value of an enum and only warn. *Scope:* MySQL and MariaDB. Strict mode is on by default.

On MongoDB, the *validator* of the collection, a rule by which MongoDB checks documents, contains the values.[^POS-89680] The ORM client also checks each value before it writes it.[^POS-98653] A validator can't list values of every type, for example no dates, so an enum of such a type is refused in a collection that Prisma ORM manages.[^POS-67936]

[^POS-98653]: **POS-98653.** The ORM client for MongoDB must check whether a value belongs to its enum before it writes it. *Scope:* Every write of the ORM client to a field with an enum on MongoDB. *Explained in:* [Choosing a type](choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)
[^POS-67936]: **POS-67936.** Prisma ORM must refuse an enum of a type whose values a validator can't list, such as dates. *Scope:* Collections on MongoDB that Prisma ORM manages.

## `migration plan` can only add values to a native PostgreSQL enum

Some databases already have enum types of PostgreSQL, objects of their own beside the tables, as Supabase does. The contract lists such a type if the models have the block `native_enum` for it, and a field that uses it has the type `pg.enum(...)`:[^POS-93819]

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

The database type enforces the values, so there is no check for them.[^POS-39255] If Prisma ORM manages the type, `migration plan` can append a value, because this is the one change that PostgreSQL makes without rewriting the table. It changes nothing in types that something else manages, such as those of Supabase.[^POS-18997] To rename, remove or reorder values, the team writes the migration by hand.[^POS-18997] To remove or reorder them, PostgreSQL has to build a new type and rewrite every row. Migrations have to take effect as a whole or not at all, and a new value can't be used in the transaction that adds it ([ADR 286](../../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md)).

[^POS-18997]: **POS-18997.** The only change that `migration plan` may make to the values of an existing native enum type is to append one. *Scope:* PostgreSQL. To rename, remove or reorder values, the team writes the migration by hand. A type with another control policy than `managed`, such as those of Supabase's own schemas, isn't changed at all.

`db.nativeEnums` lists the values of these types.[^POS-44702] Each member has its value as its name there.

[^POS-44702]: **POS-44702.** `db.nativeEnums` must list the values of the native enum types that the contract describes. *Scope:* PostgreSQL. Each member has its value as its name there.

## A list and its elements are nullable independently

| In the Prisma schema | In TypeScript |
| --- | --- |
| `String[]` | a list of texts |
| `String?[]` | a list whose elements can be `null` |
| `String[]?` | a list of texts, or `null` |
| `String?[]?` | both[^POS-39369] |

[^POS-39369]: **POS-39369.** Whether a list can be `null` and whether its elements can must be stated separately. *Scope:* Every list, as in `String?[]` and `String[]?`.

On PostgreSQL, Prisma ORM adds a check constraint if the elements of a list must not be `NULL`, in each table that it manages, because the database can't express this in the type of a column.[^POS-68294] There is no option to leave it out, because TypeScript would then promise more than the database ensures.[^POS-68294] When a contract is made from a database without such a check, the list is therefore written as `String?[]`, and the same is done for a schema of Prisma 7, which never created one ([ADR 258](../../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md)).[^POS-96002]

[^POS-96002]: **POS-96002.** A list from a database without Prisma ORM's own check on its elements must be written as one whose elements can be `null`. *Scope:* `contract infer` on PostgreSQL, which recognizes the check by its name. A check that somebody has written by hand doesn't count, and is written as `@@check`. In the schema of a Prisma 7 project as a contract source, every list is read in this way, because Prisma 7 never created such a check.

## A value object is a `jsonb` column on PostgreSQL

`address` is a `jsonb` column on PostgreSQL, and a document inside the document of the order on MongoDB.[^POS-60882] The value object has no codec of its own, because it isn't a single value.[^POS-43035] Each of its fields has one, is a value object again, or is a union of such types.

[^POS-60882]: **POS-60882.** A value object must be a `jsonb` column on PostgreSQL. *Scope:* Every value object on PostgreSQL. On MongoDB, it is a document inside the document of its owner. *Explained in:* [Types and values](../types-and-values.md#use-a-value-object-if-you-know-the-fields-and-otherwise-json)
[^POS-43035]: **POS-43035.** A value object must have no codec of its own: each of its fields has one, is a value object again, or is a union of such types. *Scope:* Every value object.

In a table that Prisma ORM manages, the check constraint on PostgreSQL has these conditions:[^POS-43202]

- Each required field has to be there. A field that can be `null` may be missing.[^POS-79775]
- No other field may be there.
- Each value has to have the JSON type that its codec writes.[^POS-43202] A decimal, for example, is a text in JSON.
- A field with an enum may only have one of its values.[^POS-14737]

[^POS-79775]: **POS-79775.** A field of a value object that can be `null` may be missing in the stored object. *Scope:* Every value object on PostgreSQL.
[^POS-14737]: **POS-14737.** The check constraint of a value object must allow a field with an enum only the values of the enum. *Scope:* PostgreSQL, in tables that Prisma ORM manages.

A renamed field of a value object needs a migration, because the names of the fields are in every row. So the contract has the value object in the section `storage`, and if a field is renamed, `migration plan` sees it as it sees a renamed column.[^POS-31465] On PostgreSQL, the migration also replaces the check.[^POS-15909] PostgreSQL then locks the table and reads every row, which can take long for a large one ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).

[^POS-31465]: **POS-31465.** Value objects must be defined in the section `storage`, so that a migration sees a changed field name. *Scope:* Every value object, because the names of its fields are stored in every row or document. *Explained in:* [Glossary](../../glossary.md#value-object), [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored)
[^POS-15909]: **POS-15909.** A migration that renames a field of a value object must also replace the check constraint. *Scope:* PostgreSQL, in tables that Prisma ORM manages. PostgreSQL then locks the table and reads every row.

A value object can contain itself, such as an entry of a menu with a list of further entries.[^POS-81312] The database can't check this to any depth. It checks the entry in full, and below the point where the same type begins again, it accepts any object.[^POS-43202]

[^POS-81312]: **POS-81312.** A value object may contain other value objects, and also itself. *Scope:* Every value object. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#each-field-states-its-type-and-whether-it-can-be-null)

On MongoDB, a query can use a field inside a value object, with the same operators as any other field of its type.[^POS-81610] TypeScript checks the path to it, unless the query uses `rawPath` for a field that the contract doesn't know ([ADR 180](../../../architecture%20docs/adrs/ADR%20180%20-%20Dot-path%20field%20accessor.md)).[^POS-12453]

[^POS-81610]: **POS-81610.** A field inside a stored object must be named by its path as text, such as `user("address.city")`, with the same operations as other fields. *Scope:* The ORM client and the query builder on MongoDB. There is no chain such as `user.address.city`, because nobody could tell a field from an operation in it. *Explained in:* [Queries on MongoDB](../queries/mongodb.md#a-field-inside-a-value-object-is-named-by-its-path)
[^POS-12453]: **POS-12453.** TypeScript must check the path to a field inside a value object. *Scope:* Queries on MongoDB. With `rawPath`, a query can use a field that the contract doesn't know.

## A field can be a union of several types

A *union* is a list of types and value objects from which each value of a field has one.[^POS-71083] Sometimes a field contains a number in one record and a text in another, above all in documents that have grown over the years. The contract can say so with a union. TypeScript shows `number | string`.[^POS-74417] Without this, such a field could only be described as JSON. In `contract.json`, the field names each possibility by its codec or its value object:

[^POS-71083]: **POS-71083.** A field may be a union, a list of types and value objects from which each value has one. *Scope:* Every contract, above all for documents. If the possible values share fields and one field says which kind it is, a value object with variants describes them better.
[^POS-74417]: **POS-74417.** TypeScript must show a field that is a union with all the types of the union. *Scope:* Every field that is a union.

```json
"score": {
  "nullable": false,
  "union": [
    { "codecId": "mongo/int32@1" },
    { "codecId": "mongo/string@1" }
  ]
}
```

A value object with variants is better than a union if the possible values share fields and one field says which kind it is.[^POS-71083] TypeScript then knows from this field which others there are ([ADR 179](../../../architecture%20docs/adrs/ADR%20179%20-%20Union%20field%20types.md)).

## The arktype extension checks JSON against a schema on each read

The extension for arktype brings a type for JSON columns that have a schema. With arktype, a library for TypeScript, a team can describe what a value has to look like, and check values against this description, the schema. The extension stores the values as `jsonb`[^POS-38282], and TypeScript gets the type from the schema in an emitted contract. The extension checks a value when it is read, and not when it is written.[^POS-86876] TypeScript reports a wrong value in the code. If the application gets around this, for example with data of the type `any`, the row is stored all the same. The call that has written it then fails, because it reads the row back, and so does every later read. A column with a schema can be written only in a TypeScript contract, because a Prisma schema can't contain the schema of arktype.[^POS-33278]

[^POS-38282]: **POS-38282.** An extension must bring only a codec, and no data type, if its values are values of a data type that Prisma ORM already has, and are stored in the column type of this data type. *Scope:* Every extension, such as the one for arktype, whose values are JSON documents of the type `jsonb`. A column type that has no data type yet needs one, even if its values look like those of another, such as `citext`. If the values are of another kind and are only stored in a known column type, such as a duration as text, the extension brings a data type that is stored as the known one. *Explained in:* [Adding a type](adding-a-type.md#an-extension-describes-a-type-once-for-all-parts-of-prisma-orm)
[^POS-33278]: **POS-33278.** A column with a schema of arktype can be written only in a TypeScript contract. *Scope:* Every contract that uses the extension for arktype.

The type for such columns comes from an extension, and isn't a part of the PostgreSQL target.[^POS-32609] Each library has its own way to write down a schema, and only an extension for the library can do this without losing anything ([ADR 208](../../../architecture%20docs/adrs/ADR%20208%20-%20Higher-order%20codecs%20for%20parameterized%20types.md)).

[^POS-32609]: **POS-32609.** JSON columns with the schema of a library must come from an extension for this library, and not from a target. *Scope:* Every library for schemas, such as arktype, because each has its own way to write down a schema.

