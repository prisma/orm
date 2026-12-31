---
type: Position
description: "Middleware must be told how a statement has ended: that it succeeded, that it failed, or that the application stopped reading."
---

# Scope

Every statement on every database, with the hook `activityEnded`. If the application has stopped reading and the rows then can't be closed, the statement has failed. For a call of the ORM client and other activities of packages, middleware is told the same, and for a transaction, that it succeeded or failed

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
