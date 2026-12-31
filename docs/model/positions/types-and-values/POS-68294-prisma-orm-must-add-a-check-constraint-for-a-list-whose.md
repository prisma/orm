---
type: Position
description: "Prisma ORM must add a check constraint for a list whose elements must not be `NULL`."
---

# Scope

Array columns on PostgreSQL, in tables with the control policy `managed`. There is no option to leave it out. A list of value objects is a `jsonb` column and has the check for value objects instead

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
