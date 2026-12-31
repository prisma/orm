---
type: Position
description: "The adapter must decide by itself where a statement needs a cast, and the author of a type must have nothing to set for this."
---

# Scope

PostgreSQL. Its adapter casts a parameter unless its type is one that PostgreSQL recognizes reliably, and casts a list. The exception is a value for a raw column, also a list, which never gets a cast, because a cast could cut it

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
