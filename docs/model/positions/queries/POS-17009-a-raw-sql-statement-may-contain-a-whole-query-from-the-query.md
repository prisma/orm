---
type: Position
description: "A raw SQL statement may contain a whole query, from the query builder or in raw SQL."
x-serves: [PRI-759160]
---

# Scope

Every query that returns rows, on SQL databases. An `UPDATE`, for example, can be put in only if it has a `RETURNING`

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
