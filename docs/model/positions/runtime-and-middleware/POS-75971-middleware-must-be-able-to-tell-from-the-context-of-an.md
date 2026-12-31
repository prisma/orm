---
type: Position
description: "Middleware must be able to tell from the context of an activity whether there is a transaction above it, and whether it was started on the client's runtime, on a connection, or on a transaction."
---

# Scope

Every activity on every database, with `ctx.inTransaction()` and `ctx.scope`

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
