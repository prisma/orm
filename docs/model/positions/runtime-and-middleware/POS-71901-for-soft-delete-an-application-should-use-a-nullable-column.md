---
type: Position
description: "For soft delete, an application should use a nullable column such as `deletedAt` and a function that hides the deleted rows, which its queries apply with `with`."
---

# Scope

The ORM client on every database. Prisma ORM has nothing of its own for it. On SQL databases, a middleware that rewrites queries is possible, too

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
