---
type: Position
description: "The runtime must refuse a statement that an activity sends on a connection while a transaction is open there that was opened after the activity had started."
x-follows-from: [POS-509179]
---

# Scope

SQL databases, for activities that a package has started on a connection. The statement would run in the transaction, but be reported as committed before that has committed. The package sends it on the transaction instead, or starts the activity there. On a client with a single connection and no pool, the runtime can't see it if a statement is sent through `db`

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
