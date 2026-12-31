---
type: Position
description: "All hooks of an activity must get the same context."
---

# Scope

Every activity on every database. The exception is `beforeCompile` when it runs outside of an activity: when a statement is prepared, and when the hash of a call of the ORM client is computed. It then gets a context of its own, and what it keeps in `ctx.state` isn't there in the later hooks

# Presented in

* [Glossary](../../../design/glossary.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
