---
type: Position
description: "The contract must state what enforces an enum, if something does."
---

# Scope

Every enum. On PostgreSQL, this is a native enum type, or a check constraint in the tables that Prisma ORM manages in full. On MySQL and MariaDB, it is a column of the type `enum(…)`, which an enum with text as its values gets, and which the database enforces only in strict SQL mode, its default. On MongoDB, it is the validator, in the collections that Prisma ORM manages, but not with the schema of a Prisma 6 project. In all other cases, nothing in the database enforces the enum, for example on SQLite and for an enum of integers on MySQL and MariaDB

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
