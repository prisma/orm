---
type: Position
description: "`db verify` and migrations must compare the type of a column by the data type as which it is stored, its parameters and whether it is a list, and not by the name that the database prints."
---

# Scope

SQL databases. A type that is stored as another one is compared as that one: a `DateTime` on SQLite as `text`, for example. A raw column is the exception, which is compared by its text

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
