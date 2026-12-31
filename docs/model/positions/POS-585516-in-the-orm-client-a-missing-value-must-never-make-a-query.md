---
type: Position
description: "In the ORM client, a missing value must never make a query match more rows."
---

# Scope

Both ORM clients, on SQL databases and on MongoDB, for reads, updates and deletes, and every method that is added to them. The query builder doesn't promise this (POS-564259). A read with an empty filter and a field that is left out of the data of a write are no such case: they reach no more rows than the call says (POS-227459, POS-788863)

# Presented in

* [Queries](../../design/subjects/queries.md)
* [The ORM client](../../design/subjects/queries/orm-client.md)
