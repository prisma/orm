---
type: Position
description: "An explicit type and a convenience type must never have the same name."
---

# Scope

Every database. Where they would, the explicit type gets the first of these that is possible: the second name that the database has for the type, such as `Int4` on MySQL; a suffix for the value, if this gives a meaningful name, such as `DecimalString` on SQLite; or a recorded exception, which is `PlainJson` on every database, `BsonString` on MongoDB and `IntegerBoolean` on SQLite

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
