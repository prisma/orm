---
type: Position
description: "Everything that is sent through `tx` must run on the connection of the transaction."
x-follows-from: [ASM-138878]
---

# Scope

Every transaction that is started with `db.transaction`, on SQL databases. A prepared statement runs there if it is given `tx`

# Presented in

* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
