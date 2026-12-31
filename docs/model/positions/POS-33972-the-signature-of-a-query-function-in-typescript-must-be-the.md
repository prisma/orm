---
type: Position
description: "The signature of a query function in TypeScript must be the only description of its arguments: no second one stands beside it."
---

# Scope

Every query function that a target or an extension adds on SQL databases, so that the types and the code can't describe different arguments. Its name and the hint `self` are given separately. Whether the overloads for `null` are complete isn't checked by the compiler

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
