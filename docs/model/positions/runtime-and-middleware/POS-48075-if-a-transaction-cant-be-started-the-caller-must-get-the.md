---
type: Position
description: "If a transaction can't be started, the caller must get the error, and the connection must be destroyed."
x-follows-from: [POS-731551]
---

# Scope

SQL databases, for the outermost transaction. If a middleware has refused it before anything was sent, the connection goes back to the pool. If a nested transaction can't be started, the caller gets the error, and the outer one can go on

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
