---
type: Position
description: "If a result is read after its transaction has ended, reading must fail with an error that says to do it inside the function."
---

# Scope

SQL databases, for transactions that are started with a function, and results whose rows are read on demand. A result that has been read, or that nobody reads, is no error. After a transaction that was begun on a connection by hand, rows that had already arrived may still be readable

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
