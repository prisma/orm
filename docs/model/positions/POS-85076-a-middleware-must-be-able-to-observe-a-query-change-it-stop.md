---
type: Position
description: "A middleware must be able to observe a query, change it, stop it, or answer it in place of the database."
---

# Scope

Every query on every database, with two limits. The query itself can be changed only on SQL databases, and not where it is raw SQL. On MongoDB, values that are written directly into a query of the query builder or into a raw command can't be changed

# Presented in

* [Glossary](../../design/glossary.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
