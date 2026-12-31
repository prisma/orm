---
type: Position
description: "If the store can't remove an entry that a write names, the write must succeed all the same, and only the log says so."
x-follows-from: [POS-97150]
---

# Scope

Every write that carries `invalidateAnnotation`, because the write is stored already. The entry then stays until its time is over

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
