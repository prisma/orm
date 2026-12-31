---
type: Position
description: "A query that is run many times must need its SQL written only once, if the application prepares it with `db.prepare`."
---

# Scope

SQL databases. `db.prepare` itself needs no capability. A list as a parameter needs `db.scalarList`, and a read of the ORM client with `include` needs those with which related records are loaded in the same statement. On MongoDB, it is the command that is written only once

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
