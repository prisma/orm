---
type: Position
description: "A savepoint that is rolled back must be finalized at once as rolled back, with all that is beneath it, and one that isn't must be finalized with the outermost transaction."
x-follows-from: [POS-76154]
---

# Scope

SQL databases. If a savepoint around it is rolled back, it is finalized with that one, as rolled back

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
