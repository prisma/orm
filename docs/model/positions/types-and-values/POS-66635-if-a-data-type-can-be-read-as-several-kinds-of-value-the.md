---
type: Position
description: "If a data type can be read as several kinds of value, the names of all its explicit types must have a suffix that says which one."
---

# Scope

Every database, such as `TimestamptzJsDate` and `TimestamptzString`. What counts is the data type and not the column type: SQLite stores texts, dates and JSON documents in `text` columns, but as different data types, so `Text` needs no suffix. The recorded exception is `Decimal128` on MongoDB, which has none

# Presented in

* [Glossary](../../../design/glossary.md)
* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
