---
type: Position
description: "If the timeout of a transaction runs out, `tx` must accept nothing more, the connection must be destroyed, and `db.transaction` must fail."
x-follows-from: [POS-548551, POS-731551]
---

# Scope

Every transaction with a timeout, on SQL databases. So it can't be committed any more

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
