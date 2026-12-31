---
type: Position
description: "A key that an application writes for the cache must belong to one query and one method."
x-follows-from: [POS-590463]
---

# Scope

Every key in `cacheAnnotation`. If `first()` and `all()` share one, one of them fails or returns the wrong value

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
