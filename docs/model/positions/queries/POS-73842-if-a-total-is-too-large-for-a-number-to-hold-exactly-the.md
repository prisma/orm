---
type: Position
description: "If a total is too large for a `number` to hold exactly, the query must fail with an error, and never round it."
x-follows-from: [ASM-378167]
---

# Scope

`count`, and `sum` over integers of a fixed size, in the query builder and the ORM client on SQL databases. `countBigInt` and `sumBigInt` return such totals exactly, or fail if the total is too large for the database's own type

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [Types and values](../../../design/subjects/types-and-values.md)
