---
type: Position
description: "A value of an enum must have a name in the application and a value in the database, which may differ."
---

# Scope

Every enum that is written with `enum`, except in the schema of a Prisma 7 project. Without a value of its own, the name is the value. In a native enum type, also one from a Prisma 7 schema, each value has itself as its name

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
