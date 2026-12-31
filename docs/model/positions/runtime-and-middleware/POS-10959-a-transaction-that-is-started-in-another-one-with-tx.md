---
type: Position
description: "A transaction that is started in another one, with `tx.transaction`, must always run in a savepoint, and never join the outer one."
---

# Scope

SQL databases, to any depth. There is no option to choose otherwise. If it joined the outer one, and the caller handled its error, the changes made before the error would stay and be committed

# Presented in

* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
