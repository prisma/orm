---
type: Position
description: "When a write that names entries of the cache has returned, the store must have been asked to remove them and have answered."
x-follows-from: [POS-63973]
---

# Scope

Every write that carries `invalidateAnnotation`. In a transaction, this is so when `db.transaction` returns, so a slow store holds up the call

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
