---
type: Position
description: "A call of the ORM client outside of a transaction must be finalized as committed only if it succeeded and everything beneath it is committed, and otherwise as unknown."
x-follows-from: [POS-27225]
---

# Scope

SQL databases. The same applies to every activity of a package

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
