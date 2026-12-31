---
type: Position
description: "The state that a middleware keeps with `ctx.state(key)` must belong to one activity alone, and be dropped when the activity is finalized."
x-follows-from: [POS-29827]
---

# Scope

Every activity on every database, so that two runs of the same plan at the same time can't mix up their data

# Presented in

* [Glossary](../../../design/glossary.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
