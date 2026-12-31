---
type: Position
description: "Whoever writes raw SQL has to see to it that the contract lists the capabilities which it uses."
x-follows-from: [POS-47896]
---

# Scope

Raw SQL statements, and pieces of raw SQL in a query. Prisma ORM doesn't notice which capabilities they use, so no command and no error tells that one is missing in the contract

# Presented in

* [Queries](../../design/subjects/queries.md)
