---
type: Position
description: "If a connection breaks after a statement was sent outside of a transaction, an application has to look in the database whether the changes are stored before it sends the statement again."
x-follows-from: [ASM-855388, POS-15191]
---

# Scope

Writes on SQL databases. After a commit that has failed, POS-430838 says the same

# Presented in

* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
