---
type: Position
description: "If a join can leave a side without a row, the type of the result must let every column of this side be `null`, also one that is never `NULL` in its table."
x-follows-from: [POS-75071]
---

# Scope

Joins in the query builder for SQL databases. An inner join adds `null` to neither side, a left join to the right one, a right join to the left one, and a full join to both

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
