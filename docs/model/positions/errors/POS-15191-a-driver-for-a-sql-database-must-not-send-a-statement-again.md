---
type: Position
description: "A driver for a SQL database must not send a statement again after its connection has failed or the answer has taken too long: the application gets the error and decides itself whether to retry."
x-serves: [PRI-318604]
x-follows-from: [ASM-855388]
---

# Scope

Every statement, read or write, inside or outside of a transaction. A driver repeats only a prepared statement that has failed because the database no longer has it or because its plan is out of date, and only if the first attempt can't have stored anything

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Errors](../../../design/subjects/errors.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
