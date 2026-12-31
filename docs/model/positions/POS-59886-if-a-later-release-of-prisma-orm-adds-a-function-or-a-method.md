---
type: Position
description: "If a later release of Prisma ORM adds a function or a method with a name that an extension already uses, existing queries must still call the extension's."
---

# Scope

SQL databases: built-in functions, methods of a field and of the ORM client, and an aggregate of the target if the extension's is an ordinary function. The same applies to a function that the target or one of Prisma's own extensions adds for another type: a call through `fns` whose first argument is a plain value still calls the extension's. The exception are names of the target or of Prisma's own extensions where neither can give way, such as two functions for the same type: the client then refuses to start (POS-40765)

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
