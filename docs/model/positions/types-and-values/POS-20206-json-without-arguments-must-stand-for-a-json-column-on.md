---
type: Position
description: "`Json` without arguments must stand for a `json` column on PostgreSQL, and `Json(storage: jsonb)` for a `jsonb` column."
---

# Scope

PostgreSQL, in a contract source for Prisma 8. In a Prisma 7 schema, `Json` is a `jsonb` column, so it becomes `Json(storage: jsonb)` when the team moves to a Prisma 8 schema, but `Json @db.Json` is a `json` column and becomes `Json`. A `jsonb` column would suit most applications better, because it can be compared and indexed

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
