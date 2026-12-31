---
type: Position
description: "The cache must answer and store only reads that carry `cacheAnnotation`."
---

# Scope

Every read. One with `cacheAnnotation({ bypass: true })` neither uses the cache nor fills it
