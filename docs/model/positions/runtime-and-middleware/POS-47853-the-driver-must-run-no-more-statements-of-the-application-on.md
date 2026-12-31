---
type: Position
description: "The driver must run no more statements of the application on a connection on which the start or the end of a transaction got no answer, or the rollback was refused."
x-follows-from: [POS-731551]
---

# Scope

PostgreSQL, for the outermost transaction, because a later write could end up in a transaction that nobody commits. A client with only one connection has to be created anew

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
