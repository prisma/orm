---
type: Position
description: "When an activity is finalized, middleware must be told one of three outcomes: committed, rolled back, or unknown."
x-follows-from: [ASM-855388]
---

# Scope

Every activity on every database. The outcome is unknown if the runtime can't tell whether the changes were kept

# Presented in

* [Glossary](../../../design/glossary.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
