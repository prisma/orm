---
type: Position
description: "The rows of a query must come back in the same way however it is written: `await` gives all of them as a list, and `for await` one after the other."
---

# Scope

Every query that can return many rows, from the ORM client, the query builder or raw SQL. `first()` gives a promise of a single record, and `groupBy(…).aggregate(…)` a promise of a list. If the ORM client loads relations with queries of their own, the rows arrive only when the last statement is finished

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
