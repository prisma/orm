---
type: Position
description: "An application that needs a condition for every query, such as one that keeps the data of customers apart, needs a safeguard in the database as well as middleware."
x-follows-from: [ASM-336997, POS-900513]
---

# Scope

Every application on a SQL database, because middleware can't rewrite raw SQL. An example of such a safeguard is row-level security

# Presented in

* [Principles](../../../design/principles.md)
* [Queries](../../../design/subjects/queries.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
