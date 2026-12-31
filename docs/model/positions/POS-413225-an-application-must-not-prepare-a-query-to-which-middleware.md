---
type: Position
description: "An application must not prepare a query to which middleware is to add a condition that depends on the present request, such as the one for a tenant."
x-follows-from: [POS-39440]
---

# Scope

SQL databases. The condition would stay as it was when the query was prepared, so a run for another tenant returns the rows of the first, or those of all tenants if there was no tenant yet. The application sends the query as an ordinary one, or its author writes the condition into it, with a parameter that each run supplies. The second doesn't help if a middleware stops every query without a tenant, or adds its own condition for the first one

# Presented in

* [Queries](../../design/subjects/queries.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Prepared statements](../../design/subjects/runtime-and-middleware/prepared-statements.md)
* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
