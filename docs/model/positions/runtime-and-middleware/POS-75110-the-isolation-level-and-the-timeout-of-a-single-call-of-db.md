---
type: Position
description: "The isolation level and the timeout of a single call of `db.transaction` must win over those of the client."
x-follows-from: [POS-548551]
---

# Scope

SQL databases. With `timeout: null`, a call turns off the client's timeout

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
