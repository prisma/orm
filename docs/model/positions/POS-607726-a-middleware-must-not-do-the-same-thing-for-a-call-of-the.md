---
type: Position
description: "A middleware must not do the same thing for a call of the ORM client and for the statements beneath it, because it would do it twice."
x-follows-from: [POS-73758]
---

# Scope

Every middleware on SQL databases that acts on each activity, for example one that announces each write to another service

# Presented in

* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
