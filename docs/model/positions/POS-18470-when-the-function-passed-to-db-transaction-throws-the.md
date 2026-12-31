---
type: Position
description: "When the function passed to `db.transaction` throws, the transaction must be rolled back, and the caller must get the original error."
---

# Scope

SQL databases. If the rollback fails, or can't be sent because a savepoint is still open, the caller gets an error that says so and has the original one as its cause. If the timeout has run out before, the caller gets the error of the timeout, and the connection is destroyed instead

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
