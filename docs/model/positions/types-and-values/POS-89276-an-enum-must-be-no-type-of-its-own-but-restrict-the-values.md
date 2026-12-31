---
type: Position
description: "An enum must be no type of its own, but restrict the values of a column with an ordinary type."
---

# Scope

Every enum that is written with `enum`, except in the schema of a Prisma 7 project, so the code that works with columns and codecs needs no special case. On MySQL and MariaDB, the column of an enum with text as its values has the database's own type `enum`. In a Prisma 7 schema, `enum` describes a native enum type of PostgreSQL

# Presented in

* [Glossary](../../../design/glossary.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
