---
type: Position
description: "An application that runs in several processes and uses the cache needs a store that all of them share."
x-follows-from: [POS-43741, POS-97741]
---

# Scope

Every application with the cache. The supplied store is in the memory of one process, so a removal would reach only one, and the others would go on with the old rows until these expire. Prisma ORM supplies no shared store

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
