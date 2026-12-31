---
type: Position
description: "On MySQL and MariaDB, Prisma ORM must use the column type `enum(…)` for an enum whose values are text, unless `@@type` names another codec, and add no check."
---

# Scope

Every enum on these databases. An enum with integers has an `int` column, unless `@@type` names another codec, and also no check

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
