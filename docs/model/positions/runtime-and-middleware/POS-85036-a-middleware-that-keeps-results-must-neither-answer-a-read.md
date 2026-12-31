---
type: Position
description: "A middleware that keeps results must neither answer a read in a transaction from them nor keep the result of such a read."
x-follows-from: [POS-35400]
---

# Scope

Every middleware like the cache, because the read has to see the transaction's own changes, which others must not see yet

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
