---
type: Position
description: "A nested transaction must take no isolation level and no timeout."
x-follows-from: [POS-10959]
---

# Scope

SQL databases. An activity of a package, whose `transaction` has options because it can also begin a transaction, refuses them at run time if a transaction is open already

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
