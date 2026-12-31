---
type: Position
description: "If the type of a raw column is a type name but not in the form that the database prints, `contract emit` must accept it, and the check after the migration must fail."
x-follows-from: [POS-54679, POS-38374]
---

# Scope

Every raw column, such as `int4` instead of `integer` on PostgreSQL. `db verify` names the text to write. On SQLite, this can't happen in a table that a migration creates, because SQLite reports the type as the migration has written it

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
