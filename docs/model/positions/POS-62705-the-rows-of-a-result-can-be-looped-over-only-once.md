---
type: Position
description: "The rows of a result can be looped over only once."
---

# Scope

Every query whose result can be both awaited and looped over, such as `all()` and `query` with a plan. A second loop, a loop after an `await`, or an `await` after a loop fails with an error that says what to do. A second `await` gives the same array again. A list that a call has returned by a promise, as `groupBy(…).aggregate(…)` does, is an ordinary array

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
