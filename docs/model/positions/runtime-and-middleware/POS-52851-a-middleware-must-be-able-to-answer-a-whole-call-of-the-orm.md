---
type: Position
description: "A middleware must be able to answer a whole call of the ORM client, and the client must then send no statement for it."
x-follows-from: [POS-73758, POS-76927]
---

# Scope

The ORM client on SQL databases, with the hook `intercept.onActivity`. On MongoDB, a middleware answers a single statement

# Presented in

* [Glossary](../../../design/glossary.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
