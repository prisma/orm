---
type: Position
description: "The cache must remove the entries that a write names only when the write is finalized, and not if it was rolled back."
x-follows-from: [POS-56672, POS-93954]
---

# Scope

Every write that carries `invalidateAnnotation`. If the outcome is unknown, it removes them, too

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [The cache](../../design/subjects/runtime-and-middleware/the-cache.md)
