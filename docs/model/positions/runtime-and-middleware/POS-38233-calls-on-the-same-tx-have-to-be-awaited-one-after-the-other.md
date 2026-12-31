---
type: Position
description: "Calls on the same `tx` have to be awaited one after the other if one of them is a nested transaction or a write of the ORM client with several statements."
x-follows-from: [POS-93839]
---

# Scope

SQL databases. Otherwise the others can be refused, and then the transaction usually fails and its connection is destroyed

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
