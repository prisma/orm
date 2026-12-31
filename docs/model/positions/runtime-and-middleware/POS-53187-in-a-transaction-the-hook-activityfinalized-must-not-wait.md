---
type: Position
description: "In a transaction, the hook `activityFinalized` must not wait for another connection from the same pool."
x-follows-from: [POS-63973, POS-70271]
---

# Scope

Every middleware on SQL databases, because all connections can be held by transactions that wait in this way. A query through the same runtime waits for one, too

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
