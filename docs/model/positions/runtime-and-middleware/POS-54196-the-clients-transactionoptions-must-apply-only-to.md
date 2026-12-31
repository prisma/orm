---
type: Position
description: "The client's `transactionOptions` must apply only to transactions that the application starts with a function."
x-follows-from: [POS-548551]
---

# Scope

SQL databases. A transaction that the ORM client opens by itself for a write doesn't take them over, and neither does one that is begun on a connection by hand

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
