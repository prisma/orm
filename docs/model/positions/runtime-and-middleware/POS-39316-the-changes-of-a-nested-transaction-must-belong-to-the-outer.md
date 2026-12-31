---
type: Position
description: "The changes of a nested transaction must belong to the outer one when its function has returned and its savepoint is released, and be stored only when the outermost one commits."
x-follows-from: [POS-10959]
---

# Scope

SQL databases. If the savepoint can't be released, its changes are undone, the nested call fails with `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the outer transaction can go on. On PostgreSQL, this happens if a statement in the nested transaction has failed and its function has caught the error and returned. If undoing the changes fails, too, the whole transaction is closed

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
