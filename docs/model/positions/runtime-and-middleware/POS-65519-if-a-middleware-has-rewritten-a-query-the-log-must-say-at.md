---
type: Position
description: "If a middleware has rewritten a query, the log must say at debug level which one it was, and the plan itself carries no note of it."
x-follows-from: [POS-92282]
---

# Scope

Every query on SQL databases that `beforeCompile` changes

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
