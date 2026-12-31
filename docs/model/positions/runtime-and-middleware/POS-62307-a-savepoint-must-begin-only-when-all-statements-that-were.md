---
type: Position
description: "A savepoint must begin only when all statements that were sent before on the outer transaction have failed or been answered."
x-follows-from: [ASM-138878]
---

# Scope

SQL databases. A query counts as answered when its first row arrives. If the driver fetches rows in batches, as with `cursor` on PostgreSQL, the savepoint waits until the loop over them has ended

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
