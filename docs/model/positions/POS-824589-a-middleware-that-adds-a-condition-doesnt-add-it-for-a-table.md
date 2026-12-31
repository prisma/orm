---
type: Position
description: "A middleware that adds a condition doesn't add it for a table that is named only in a piece of raw SQL."
x-follows-from: [POS-17697]
---

# Scope

Queries of the query builder and the ORM client with a piece of raw SQL, on SQL databases. The middleware can rewrite what the builder has made, and doesn't see what the text names. Prisma ORM doesn't report this, so an application that needs the condition for every query also needs a safeguard in the database (POS-900513)

# Presented in

* [Queries](../../design/subjects/queries.md)
