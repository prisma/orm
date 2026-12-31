---
type: Position
description: "A rule that nobody may ever get around has to be enforced in the database, and not by middleware alone."
x-follows-from: [ASM-336997, POS-17697, POS-39440, POS-52851, POS-82572, POS-890973]
---

# Scope

Every application, for example a multi-tenant one that keeps the data of its customers apart. Middleware can add nothing to raw SQL, a prepared statement keeps the condition from the moment when it was prepared, the cache can answer before a condition is added, and what an extension sends on the connection itself passes no middleware. An example of a safeguard in the database is row-level security

# Presented in

* [Principles](../../design/principles.md)
* [Queries](../../design/subjects/queries.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
