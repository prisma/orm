---
type: Position
description: "The only change that `migration plan` may make to the values of an existing native enum type is to append one."
x-follows-from: [ASM-111515]
---

# Scope

PostgreSQL. To rename, remove or reorder values, the team writes the migration by hand. A type with another control policy than `managed`, such as those of Supabase's own schemas, isn't changed at all

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
