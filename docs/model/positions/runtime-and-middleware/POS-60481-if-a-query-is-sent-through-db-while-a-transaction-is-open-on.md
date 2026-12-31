---
type: Position
description: "If a query is sent through `db` while a transaction is open on the only connection of a client without a pool, middleware is told that its change was committed before the transaction has committed."
x-follows-from: [ASM-138878, POS-17873]
---

# Scope

PostgreSQL, on a connection of the serverless client or on a client that was given a single client of the library `pg`. The runtime can't see that the query runs in the transaction

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
