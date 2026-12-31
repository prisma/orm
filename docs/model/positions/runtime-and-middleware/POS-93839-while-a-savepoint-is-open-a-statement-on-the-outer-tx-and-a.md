---
type: Position
description: "While a savepoint is open, a statement on the outer `tx` and a second savepoint beside the first one must be refused with an error, and not made to wait."
x-follows-from: [ASM-138878]
---

# Scope

SQL databases. The savepoint of a write of the ORM client that takes several statements counts, too, and a statement sent on the connection of the transaction is refused in the same way. The outer transaction can't be committed or rolled back in order while a savepoint is open. It ends then only by its timeout, or because its connection is released or destroyed

# Presented in

* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
