---
type: Position
description: "A savepoint must appear to middleware as a transaction beneath another activity, for which `ctx.inTransaction()` is true."
x-follows-from: [POS-10959]
---

# Scope

SQL databases, also for the savepoint of a write of the ORM client. The statements that open and end it don't appear

# Presented in

* [Glossary](../../../design/glossary.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
