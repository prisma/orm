---
type: Position
description: "An explicit type must be named after the column type of its database, or, if the database has none for such a value, after what the stored value means."
---

# Scope

Every database, such as `Int4` on PostgreSQL and `DateString` on SQLite. If this would be the name of a convenience type, another name is used, first of all the second name that the database has for the type, such as `Int4` for `int` on MySQL. MySQL also uses its second name where this is PostgreSQL's name for the same column type, such as `Float8` for `double`, so that one column type has one name on all SQL databases. Exceptions are recorded, such as `PlainJson`, `BsonString` on MongoDB and `IntegerBoolean` on SQLite, and the types for `decimal` on MySQL, which are called `NumericBigNumber` and `NumericString` as on PostgreSQL

# Presented in

* [Glossary](../../../design/glossary.md)
* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
