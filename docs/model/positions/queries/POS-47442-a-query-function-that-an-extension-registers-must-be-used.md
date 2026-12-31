---
type: Position
description: "A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types."
---

# Scope

Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
