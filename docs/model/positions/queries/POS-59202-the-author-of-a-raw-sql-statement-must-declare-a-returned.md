---
type: Position
description: "The author of a raw SQL statement must declare a returned column of a table with the table's column, and a computed one with the codec that reads it."
x-follows-from: [POS-23014]
---

# Scope

Every column in `returnsRow`. A column of a table brings its type and whether it can be `NULL`

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
