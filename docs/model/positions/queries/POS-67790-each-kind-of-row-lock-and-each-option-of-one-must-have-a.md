---
type: Position
description: "Each kind of row lock and each option of one must have a capability of its own."
x-follows-from: [POS-79829]
---

# Scope

SQL databases, in the query builder and the ORM client, such as `db.forUpdate` and `db.lockSkipLocked`. In the ORM client, a lock always needs `db.lockOf` as well, because it names the table whose rows are to be locked

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
