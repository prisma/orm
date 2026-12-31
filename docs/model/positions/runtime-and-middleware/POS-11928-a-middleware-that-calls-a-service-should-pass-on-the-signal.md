---
type: Position
description: "A middleware that calls a service should pass on the signal with which the application can abort the query."
x-follows-from: [POS-23267]
---

# Scope

Every middleware, if the application has given a signal. It is `ctx.signal`

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
