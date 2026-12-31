---
type: Position
description: "The cache must remove the entries that a write names only when the write is finalized, and not if it was rolled back."
---

# Scope

Every write that carries `invalidateAnnotation`. If the outcome is unknown, it removes them, too
