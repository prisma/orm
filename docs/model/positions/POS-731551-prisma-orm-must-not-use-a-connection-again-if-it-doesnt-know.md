---
type: Position
description: "Prisma ORM must not use a connection again if it doesn't know in which state a transaction on it is."
x-follows-from: [ASM-138878]
---

# Scope

SQL databases. The connection is destroyed, because a later query could otherwise end up in a transaction that nobody ends

# Presented in

* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
