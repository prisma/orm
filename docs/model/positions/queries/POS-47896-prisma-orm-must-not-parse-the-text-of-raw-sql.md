---
type: Position
description: "Prisma ORM must not parse the text of raw SQL."
---

# Scope

Every raw statement on SQL databases. A parser would have to know the SQL of every database, and would fail on the unusual statements for which people need raw SQL. What Prisma ORM knows about the result is what the author has declared

# Presented in

* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Queries](../../../design/subjects/queries.md)
* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
