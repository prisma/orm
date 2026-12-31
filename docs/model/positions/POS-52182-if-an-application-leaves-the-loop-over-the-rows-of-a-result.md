---
type: Position
description: "If an application leaves the loop over the rows of a result early, middleware must be told that the statement was stopped."
x-follows-from: [POS-23088]
---

# Scope

Every query of which at least one row was asked for. If closing the rows then fails, middleware is told that the statement failed. One whose result is dropped before the first row was asked for has never started

# Presented in

* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
