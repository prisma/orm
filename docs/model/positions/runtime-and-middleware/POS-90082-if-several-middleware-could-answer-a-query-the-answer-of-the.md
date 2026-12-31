---
type: Position
description: "If several middleware could answer a query, the answer of the first one in the list must count, and those after it must not be asked."
---

# Scope

A statement, and a whole call of the ORM client. The three lifecycle events still run for all middleware, and for a statement, `beforeCompile` and `beforeEncode` have already run for all. `onRow` doesn't run, because no row comes from the database. If a whole call is answered, no statement is started, so the hooks for statements don't run. Only `beforeCompile` can run, if a middleware asks for the hash of the call

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
