---
type: Position
description: "If several extensions have a function of the same name, and the first argument of a call through `fns` doesn't show which one is meant, the call must be refused as ambiguous."
x-follows-from: [POS-79717]
---

# Scope

Query functions on SQL databases, if the first argument is a plain value, or has a type for which none of the functions is meant. The user can pass a column, or a parameter of a prepared statement that is declared with the type. The exception is a call for which only one of the functions remains when those are left out that a later release than 8.0 has added to the target or to one of Prisma's own extensions (POS-41102)

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
