---
type: Position
description: "Prisma ORM must not retry a transaction by itself."
x-follows-from: [ASM-855388]
x-serves: [PRI-318604]
---

# Scope

Every transaction on SQL databases. The application decides whether to run it again

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
