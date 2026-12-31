---
type: Position
description: "A statement that may fail in a transaction that is to go on has to run in a nested transaction, and its error has to be caught outside of that."
---

# Scope

PostgreSQL, which otherwise refuses every further statement of the transaction. A write of the ORM client that takes several statements needs no nested transaction, because it runs in a savepoint of its own

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
