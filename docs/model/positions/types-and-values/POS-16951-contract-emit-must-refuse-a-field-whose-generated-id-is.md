---
type: Position
description: "`contract emit` must refuse a field whose generated id is longer than its column."
---

# Scope

SQL databases except SQLite, which stores longer values as well. A longer column is accepted, but on PostgreSQL a `char` column then doesn't store the id as it was generated (ASM-303391)

# Presented in

* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
