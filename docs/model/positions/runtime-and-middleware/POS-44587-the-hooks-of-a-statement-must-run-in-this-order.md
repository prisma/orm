---
type: Position
description: "The hooks of a statement must run in this order: `activityStarted`, `beforeCompile`, `beforeEncode`, `intercept`, `onRow`, `activityEnded`, `activityFinalized`."
---

# Scope

Every statement; `beforeCompile` only on SQL databases. `beforeEncode` also runs if a middleware then answers the statement, and `intercept` gets the parameters as they would be sent. For a prepared statement, `beforeCompile` runs only when it is prepared

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
