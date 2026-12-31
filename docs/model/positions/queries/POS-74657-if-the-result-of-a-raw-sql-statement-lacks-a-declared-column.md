---
type: Position
description: "If the result of a raw SQL statement lacks a declared column, Prisma ORM must report an error."
x-follows-from: [POS-23014]
---

# Scope

Every raw statement with `returnsRow`. A column that comes back without being declared is no error

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
