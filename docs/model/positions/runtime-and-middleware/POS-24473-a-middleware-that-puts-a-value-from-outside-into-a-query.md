---
type: Position
description: "A middleware that puts a value from outside into a query must put it there as a parameter, with `ParamRef.of` and the codec, and never as a literal."
x-follows-from: [POS-92282]
---

# Scope

Queries on SQL databases. `LiteralExpr.of` is for fixed values only, because it writes the value into the SQL itself

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
