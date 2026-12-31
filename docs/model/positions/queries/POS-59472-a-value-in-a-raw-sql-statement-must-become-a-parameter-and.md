---
type: Position
description: "A value in a raw SQL statement must become a parameter, and never a part of the SQL text."
---

# Scope

Every value that the author puts into `db.raw.sql`, or into a piece of raw SQL in a query of the builder or the ORM client. A whole query that is put in becomes a part of the statement, and its values are parameters, too

# Presented in

* [Queries](../../../design/subjects/queries.md)
