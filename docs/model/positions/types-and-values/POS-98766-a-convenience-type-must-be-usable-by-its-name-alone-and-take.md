---
type: Position
description: "A convenience type must be usable by its name alone, and take the argument `storage` for another column type, and `as` for another kind of value in the application if at least one database offers several."
---

# Scope

Every convenience type. `storage` is there even if a database has only one column type for it. `Int`, `Float`, `String`, `Boolean`, `Bytes` and `Json` have no `as`. The two arguments are the same on every database, except that `Decimal` on SQLite has no `as`. Their values are each database's own

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
