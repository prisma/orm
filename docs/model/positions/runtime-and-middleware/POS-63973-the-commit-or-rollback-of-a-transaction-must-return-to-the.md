---
type: Position
description: "The commit or rollback of a transaction must return to the caller only when the hooks `activityFinalized` have finished for every activity that is finalized with it, and the transaction holds its connection until then."
x-follows-from: [POS-76154]
---

# Scope

SQL databases, so a slow hook holds up the connection. The commit or rollback doesn't wait for an activity that is still running, such as a statement whose rows are still being read, nor for what has already ended beneath such an activity: their hooks run when it ends. When a savepoint is released, nothing is finalized yet

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
