---
type: Position
description: "The hash of a statement must be computed from the contract's storage hash, the text and the parameters, and not show in which way the query was written."
---

# Scope

The hash that can serve as the key of a cached result. On MongoDB, the command takes the place of the text and the parameters. SQL that differs only in spaces or in upper and lower case has another hash

# Presented in

* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
