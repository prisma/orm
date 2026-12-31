---
type: Position
description: "A package that starts an activity has to end it in every case: as succeeded, with the result, as failed, or as stopped if the caller has stopped reading."
---

# Scope

Every activity that a package starts, on SQL databases. If a middleware has answered it, the package needn't pass the result. If the activity isn't ended, middleware isn't told of the end, and `db.close()` waits forever. Without the result, a cache can't store it

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
