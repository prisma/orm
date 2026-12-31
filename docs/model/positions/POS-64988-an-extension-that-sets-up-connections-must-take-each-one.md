---
type: Position
description: "An extension that sets up connections must take each one from the runtime, and never from the driver."
---

# Scope

Extensions that extend the runtime of a SQL database, because the runtime checks the contract signature before it gives out the first connection. If this happened while the extension already holds one from the driver, it would need a second connection, and a pool with only one would block itself

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
