---
type: Position
description: "A list from a database without Prisma ORM's own check on its elements must be written as one whose elements can be `null`."
---

# Scope

`contract infer` on PostgreSQL, which recognizes the check by its name. A check that somebody has written by hand doesn't count, and is written as `@@check`. In the schema of a Prisma 7 project as a contract source, every list is read in this way, because Prisma 7 never created such a check

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
