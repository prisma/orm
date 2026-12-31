---
type: Position
description: "An activity must be finalized at most once."
---

# Scope

Every activity on every database. One that doesn't end is never finalized, for example because the process stops before, or because somebody reads rows by hand with `next()` and drops the iterator without calling `return()`

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
