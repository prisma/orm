---
type: Position
description: "An activity that is still running when its transaction ends must be finalized when it ends itself, with the outcome of the transaction."
x-follows-from: [POS-76154]
---

# Scope

SQL databases: a statement whose rows are still being read, also if the reading ends because the next read fails, and an activity that a package hasn't ended yet

# Presented in

* [Glossary](../../../design/glossary.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
