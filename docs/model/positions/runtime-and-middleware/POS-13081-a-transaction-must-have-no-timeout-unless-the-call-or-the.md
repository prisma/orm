---
type: Position
description: "A transaction must have no timeout unless the call or the client names one."
x-follows-from: [POS-548551]
---

# Scope

Every transaction on SQL databases. The client's timeout doesn't apply to a transaction that the ORM client opens by itself, nor to one that is begun on a connection by hand

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
