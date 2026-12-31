---
type: Position
description: "`countBigInt` and `sumBigInt` must return an exact `bigint` or fail, `avgDecimal` must return the database's decimal mean without converting it to a `number`, and the author must choose them for each call."
x-follows-from: [POS-73842]
---

# Scope

Aggregates on SQL databases. `avgDecimal` exists only where the database has a decimal result for it, such as PostgreSQL. A mean such as 1/3 is as exact as the database computes it. There is no choice for all calls at once

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
* [Types and values](../../../design/subjects/types-and-values.md)
