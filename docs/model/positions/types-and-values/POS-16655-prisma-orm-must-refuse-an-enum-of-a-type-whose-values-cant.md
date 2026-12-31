---
type: Position
description: "Prisma ORM must refuse an enum of a type whose values can't be compared or can't be listed in a check, and say what to use instead."
---

# Scope

Every contract source. A type whose codec can't be used for enums is refused in every table, such as `json`, `jsonb`, `bytea` and pgvector's `vector` on PostgreSQL. Other types whose values can't be listed, such as `boolean`, are refused on PostgreSQL only in the tables that Prisma ORM manages, because only these get a check

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
