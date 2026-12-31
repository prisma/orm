---
type: Position
description: "A middleware that wants its state for itself should use a `Symbol` as the key of `ctx.state`."
x-follows-from: [POS-88566]
---

# Scope

Every middleware. A string is allowed, too, but two that use the same key share the object

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
