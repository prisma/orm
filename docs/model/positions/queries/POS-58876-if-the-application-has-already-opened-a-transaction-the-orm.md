---
type: Position
description: "If the application has already opened a transaction, the ORM client must run a write that takes several statements in a savepoint of it."
x-follows-from: [POS-91882]
---

# Scope

Every such write on SQL databases. If it fails, the application's transaction can go on, unless the database has ended the whole transaction, as MySQL does after a deadlock

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
