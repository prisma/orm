---
type: Position
description: "If the function of a nested transaction throws, only its own changes must be undone, the caller must get the error, and the outer transaction can go on."
x-follows-from: [POS-10959]
---

# Scope

SQL databases. If undoing them fails, for example because the database has ended the whole transaction, the whole transaction is closed

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
