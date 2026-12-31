---
type: Position
description: "The activities in a transaction must be finalized when it ends, with the outcome of the transaction."
x-follows-from: [POS-21269]
---

# Scope

SQL databases. Those in a savepoint that is rolled back are finalized at once. One that is still running when the transaction ends is finalized when it ends itself, with the same outcome, and so is everything beneath it

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
