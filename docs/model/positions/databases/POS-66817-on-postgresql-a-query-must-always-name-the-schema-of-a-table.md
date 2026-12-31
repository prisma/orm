---
type: Position
description: "On PostgreSQL, a query must always name the schema of a table, even if the contract has only one."
x-follows-from: [POS-17899]
---

# Scope

Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`

# Presented in

* [Principles](../../../design/principles.md)
* [Databases](../../../design/subjects/databases.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
