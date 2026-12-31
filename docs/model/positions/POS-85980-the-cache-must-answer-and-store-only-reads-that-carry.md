---
type: Position
description: "The cache must answer and store only reads that carry `cacheAnnotation`."
x-serves: [PRI-913578]
---

# Scope

Every read. One with `cacheAnnotation({ bypass: true })` neither uses the cache nor fills it

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [The cache](../../design/subjects/runtime-and-middleware/the-cache.md)
