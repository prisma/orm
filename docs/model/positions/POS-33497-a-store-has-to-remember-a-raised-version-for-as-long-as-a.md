---
type: Position
description: "A store has to remember a raised version for as long as a read can take."
x-follows-from: [POS-93646]
---

# Scope

Every store. The one that comes with the cache remembers it for the lifetime of an entry, so a read that takes even longer can still store old rows

# Presented in

* [The cache](../../design/subjects/runtime-and-middleware/the-cache.md)
