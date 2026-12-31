---
type: Position
description: "Middleware must see the activities as a tree, so that it can tell which statements belong to which transaction or call."
---

# Scope

Every activity. A statement in a transaction lies beneath it, and one that a call of the ORM client sends lies beneath the call. The ORM client reports its calls on SQL databases only, and on MongoDB, each statement stands alone

# Presented in

* [Glossary](../../../design/glossary.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
