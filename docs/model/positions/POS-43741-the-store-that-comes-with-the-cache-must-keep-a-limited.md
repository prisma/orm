---
type: Position
description: "The store that comes with the cache must keep a limited number of entries for a fixed time."
---

# Scope

The store that `createInMemoryCacheStore` makes: 1000 entries for a minute, unless the application sets something else. It is in the memory of one process, and no other process sees it

# Presented in

* [The cache](../../design/subjects/runtime-and-middleware/the-cache.md)
