---
type: Position
description: "Neither the runtime nor a middleware may ever have to parse SQL."
x-follows-from: [POS-47896]
---

# Scope

Every plan on SQL databases, also one with raw SQL. What they need to know is in the syntax tree. Of SQL that was written as text, the tree has only the text, the parameters and the declared result, so it doesn't say, for example, which tables the text uses. A query of the query builder that is put into a raw statement keeps its own tree there

# Presented in

* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
