---
type: Position
description: "An application has to remove the entries of the cache itself, with `cache.invalidate`, if the write that makes them out of date can't carry `invalidateAnnotation`."
x-follows-from: [POS-15760, POS-61125, POS-97741]
---

# Scope

A write in raw SQL, a write on MongoDB, and a change that another program has made

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
