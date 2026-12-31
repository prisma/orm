---
type: Position
description: "A query in the query builder, or a raw query, must be exactly one plan."
x-follows-from: [POS-90169]
---

# Scope

Every query in the query builder and every raw query, on every database. Work that needs several statements is written as several plans. Only a call of the ORM client can run several

# Presented in

* [Glossary](../../../design/glossary.md)
* [Queries](../../../design/subjects/queries.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
