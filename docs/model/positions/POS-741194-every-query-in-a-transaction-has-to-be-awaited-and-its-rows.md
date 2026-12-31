---
type: Position
description: "Every query in a transaction has to be awaited, and its rows read, before the function of the transaction ends."
x-follows-from: [POS-46608, POS-51099, POS-85409]
---

# Scope

SQL databases, for transactions that are started with a function, and for nested ones. A statement that isn't awaited may never be sent, and rows that weren't read can't be read any more

# Presented in

* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
