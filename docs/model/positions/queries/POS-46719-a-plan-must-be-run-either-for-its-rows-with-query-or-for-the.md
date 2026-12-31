---
type: Position
description: "A plan must be run either for its rows, with `query`, or for the number of changed rows, with `execute`."
---

# Scope

Every plan. On SQL databases, both are functions of the client. On MongoDB, they are functions of the client's runtime, and `execute` works only for updates and deletes

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
