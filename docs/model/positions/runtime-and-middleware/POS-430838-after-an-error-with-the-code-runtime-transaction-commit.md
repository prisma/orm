---
type: Position
description: "After an error with the code `RUNTIME.TRANSACTION_COMMIT_FAILED`, an application has to look in the database whether the changes are stored before it repeats the transaction."
x-follows-from: [POS-62641]
---

# Scope

SQL databases, for transactions that are started with a function. The database may still be working on the commit, so the answer is certain only once it has finished. If the connection breaks before the commit was sent, nothing is stored, and there is nothing to look for

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
