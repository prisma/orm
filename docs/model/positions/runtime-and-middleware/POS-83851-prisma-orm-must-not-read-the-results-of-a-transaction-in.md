---
type: Position
description: "Prisma ORM must not read the results of a transaction in advance so that they can be read after its end."
x-serves: [PRI-318604]
---

# Scope

SQL databases, because a large result would then fill the memory only in a transaction, and nobody would see it in the code

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
