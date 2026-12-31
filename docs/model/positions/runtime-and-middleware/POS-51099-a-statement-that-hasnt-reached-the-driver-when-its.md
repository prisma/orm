---
type: Position
description: "A statement that hasn't reached the driver when its transaction or savepoint ends must be refused, and not sent."
x-follows-from: [ASM-138878]
---

# Scope

SQL databases, with or without a timeout, because it would run outside of the transaction otherwise

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
