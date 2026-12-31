---
type: Position
description: "`db.enums` must have the values of each enum at run time, in their order, as a query returns them, and say whether a value belongs to the enum and which name it has."
---

# Scope

Every enum that is written with `enum`, except in the schema of a Prisma 7 project, for example `1n` for a `BigInt`. Native enum types of PostgreSQL are in `db.nativeEnums`, also those that a Prisma 7 schema writes with `enum`

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
