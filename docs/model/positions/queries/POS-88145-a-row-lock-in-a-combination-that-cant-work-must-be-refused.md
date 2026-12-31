---
type: Position
description: "A row lock in a combination that can't work must be refused before anything is sent."
x-serves: [PRI-245748]
---

# Scope

The query builder and the ORM client on SQL databases, for example a lock together with grouping. The exception is a lock in the query builder on the side of an outer join that can be empty: the database refuses it

# Presented in

* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
