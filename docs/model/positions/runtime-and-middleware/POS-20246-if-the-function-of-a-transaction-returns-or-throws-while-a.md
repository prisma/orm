---
type: Position
description: "If the function of a transaction returns or throws while a savepoint in it is still open, the transaction must fail, and its connection must be destroyed."
x-follows-from: [POS-93839, POS-731551]
---

# Scope

SQL databases, for example after `Promise.all` with a write of the ORM client that takes several statements

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
