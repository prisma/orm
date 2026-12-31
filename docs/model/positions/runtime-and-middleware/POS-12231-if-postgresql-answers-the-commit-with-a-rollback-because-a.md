---
type: Position
description: "If PostgreSQL answers the commit with a rollback because a statement has failed, `db.transaction` must fail with an error that says so, and not report success."
x-follows-from: [ASM-933893]
---

# Scope

PostgreSQL, if the function has caught the error of the statement and returned. Nothing is stored then. If the statement ran in a savepoint that was rolled back, the transaction can commit

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
