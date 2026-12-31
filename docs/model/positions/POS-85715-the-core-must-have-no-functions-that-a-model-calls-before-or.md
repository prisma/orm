---
type: Position
description: "The core must have no functions that a model calls before or after it is saved, no rules for validating a model, and no soft delete."
x-serves: [PRI-852760]
---

# Scope

Prisma 8. An extension or the application can provide them. In place of such functions, an application uses middleware on the lifecycle events, or its own code. It validates its data itself, and hides deleted rows with a function that its queries apply

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
