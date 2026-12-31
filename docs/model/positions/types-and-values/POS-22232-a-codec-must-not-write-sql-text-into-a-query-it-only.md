---
type: Position
description: "A codec must not write SQL text into a query: it only converts values, and the adapter writes the statement."
---

# Scope

Codecs for SQL databases. A codec describes as an expression, and not as text, how its values are written into JSON, and on MySQL and MariaDB also a cast that its parameter needs. The rule is about queries: the operations that a codec's function `onFieldEvent` returns for a migration may contain SQL

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
