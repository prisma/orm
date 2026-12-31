---
type: Position
description: "On SQLite, `Json`, `DateTime`, `Date`, `Time` and `Duration` must be stored as text."
x-follows-from: [POS-81167]
---

# Scope

SQLite, which has no column types for them. A `DateTime` is stored in UTC, and a `Duration` as the application has written it (POS-54770)

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
