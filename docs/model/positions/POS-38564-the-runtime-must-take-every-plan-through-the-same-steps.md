---
type: Position
description: "The runtime must take every plan through the same steps, whether it comes from the ORM client, the query builder or raw SQL."
---

# Scope

Every plan. Middleware can't rewrite the text of raw SQL. The first two steps of a prepared statement, rewriting the query and writing its SQL, happen only once, when it is prepared

# Presented in

* [Principles](../../design/principles.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
