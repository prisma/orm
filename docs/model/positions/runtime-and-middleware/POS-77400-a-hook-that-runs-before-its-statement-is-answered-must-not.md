---
type: Position
description: "A hook that runs before its statement is answered must not wait for a transaction that has to wait for this statement."
x-follows-from: [POS-62307, POS-70271]
---

# Scope

Every middleware on SQL databases: a nested transaction on the same `tx`, a write of the ORM client with several statements on the same `tx`, and `connection.transaction()` on the connection on which the statement runs

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
