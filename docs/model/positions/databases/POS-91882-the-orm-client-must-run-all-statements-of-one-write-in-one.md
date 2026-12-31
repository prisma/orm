---
type: Position
description: "The ORM client must run all statements of one write in one transaction, together with the reads for its result."
---

# Scope

Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
