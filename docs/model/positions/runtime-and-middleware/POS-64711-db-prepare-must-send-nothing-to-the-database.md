---
type: Position
description: "`db.prepare` must send nothing to the database."
---

# Scope

Every call of `db.prepare`, on every database. If the driver has the database keep the statement, the database learns of it on the first run on each connection. MongoDB keeps none, and neither does a SQL database with `preparedStatements: false`

# Presented in

* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
