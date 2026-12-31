---
type: Position
description: "A middleware that adds a condition for the tenant to each query has to stop a query for which it finds no tenant, and never let it pass without the condition."
---

# Scope

Queries on SQL databases for data that belongs to tenants, such as the customers of an application. This also stops such a query from being prepared when the server starts, which is right

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
