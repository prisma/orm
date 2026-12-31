---
type: Position
description: "If the commit of a transaction fails, the caller must get an error with a code of its own, because the changes may be stored all the same."
x-follows-from: [ASM-855388, POS-99698]
---

# Scope

The outermost transaction, if it is started with a function, such as with `db.transaction`, on SQL databases. The code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the error with which the commit failed is its cause, usually that of the driver. The runtime then tries to roll back, and destroys the connection if this fails, too. The code is the same in cases where nothing is stored, for example if PostgreSQL has answered the commit with a rollback, or if the runtime has refused the commit because a savepoint was still open. A `commit()` that is called by hand fails with the error itself, which is `DRIVER.TRANSACTION_ROLLED_BACK` if PostgreSQL has answered with a rollback

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
