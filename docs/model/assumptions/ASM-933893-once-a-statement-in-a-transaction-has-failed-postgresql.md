---
type: Assumption
description: "Once a statement in a transaction has failed, PostgreSQL refuses all further ones and answers a commit with a rollback, until the transaction, or a savepoint before the failure, is rolled back."
---

# Presented in

* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
