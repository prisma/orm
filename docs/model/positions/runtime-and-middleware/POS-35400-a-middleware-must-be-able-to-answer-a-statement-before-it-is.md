---
type: Position
description: "A middleware must be able to answer a statement before it is sent, with the rows or with the number of changed rows."
---

# Scope

Every statement on every database, with `intercept.onQuery` and `intercept.onExecute`. The driver then sends nothing

# Presented in

* [Glossary](../../../design/glossary.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
