---
type: Position
description: "A query on a SQL database must not check whether a value belongs to an enum."
---

# Scope

Every SQL database. Only the database can enforce the enum. Nothing does so on SQLite, for an enum of integers on MySQL and MariaDB, and for an `enum` on PostgreSQL in a table that Prisma ORM doesn't manage in full. The ORM client for MongoDB checks each value before it writes it

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
