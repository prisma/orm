---
type: Position
description: "With `@onCreate`, the client must generate a missing value before it sends the row, and with `@onUpdate`, it must do the same for an update that sets at least one field."
---

# Scope

Writes of the ORM client on every database, and of the query builder on SQL databases. The query builder on MongoDB, raw SQL and raw commands get no generated values

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
* [Types and values](../../../design/subjects/types-and-values.md)
