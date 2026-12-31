---
type: Position
description: "Middleware can't rewrite SQL that somebody has written as text."
x-follows-from: [POS-47896, POS-92282]
---

# Scope

Raw SQL statements, and pieces of raw SQL in a query. A query of the query builder that is put into a raw statement can be rewritten

# Presented in

* [Queries](../../design/subjects/queries.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
