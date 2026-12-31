---
type: Position
description: "If a middleware throws an error before the statement is sent, nothing of the statement may reach the database, and the caller must get the error."
---

# Scope

Every hook that runs before the statement is sent, on every database. The hooks of the middleware after it aren't called for this step

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
