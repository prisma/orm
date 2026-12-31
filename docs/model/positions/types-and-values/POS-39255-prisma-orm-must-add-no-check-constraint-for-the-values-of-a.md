---
type: Position
description: "Prisma ORM must add no check constraint for the values of a native enum type, because the database type enforces them."
---

# Scope

PostgreSQL. A list whose elements must not be `NULL` still has the check for that, in tables that Prisma ORM manages

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
