---
type: Position
description: "If a middleware has answered an activity, the package that started it has to check the answer, return it and send nothing."
---

# Scope

Every activity that a package starts, on SQL databases. The framework doesn't know the type of the answer, so only the package can tell whether it fits. If it doesn't fit, the package ends the activity as failed and doesn't return the answer. Otherwise it ends the activity as succeeded

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
