---
type: Position
description: "Middleware must be told of each activity that it has started, that it has ended, and that it is finalized."
---

# Scope

Every activity on every database: a statement, a transaction, and a call of the ORM client on SQL databases. If the hook of another middleware has thrown at the start, those after it aren't told of the start, and then neither of the end nor that the activity is finalized. An activity that never ends is never finalized

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
