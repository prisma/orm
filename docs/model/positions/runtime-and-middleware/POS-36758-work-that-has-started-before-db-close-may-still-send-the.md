---
type: Position
description: "Work that has started before `db.close()` may still send the statements that it needs."
x-follows-from: [POS-58351]
---

# Scope

Transactions, calls of the ORM client and other activities that a package has started, on SQL databases

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
