---
type: Position
description: "A write that moves a record from one cached list to another has to name the keys of both."
x-follows-from: [POS-97741]
---

# Scope

Every write that carries `invalidateAnnotation`, for example if a user moves to another country. The application reads the old value before the write

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
