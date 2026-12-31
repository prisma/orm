---
type: Position
description: "A key that an application writes stays the same when the contract changes, so after a deploy a read can still find an entry of the old form."
---

# Scope

Every key in `cacheAnnotation`, until the time of the entry is over. A computed key changes with the storage hash of the contract. An application that has to avoid it puts something into the key that changes with the contract

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
