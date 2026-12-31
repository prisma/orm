---
type: Position
description: "A middleware that adds a condition to queries has to add it for each table with such data, also for one that is joined or read in a subquery."
x-follows-from: [POS-45740]
---

# Scope

Queries on SQL databases, for example a condition for the tenant, such as a customer, or one that leaves out deleted rows. Prisma ORM doesn't report a table that was left out, and the query then returns rows that it must not. A table that is named only in raw SQL, the middleware can't see (POS-824589)

# Presented in

* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
