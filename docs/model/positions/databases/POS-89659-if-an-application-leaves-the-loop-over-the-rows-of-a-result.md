---
type: Position
description: "If an application leaves the loop over the rows of a result early, the driver must end the query, and give back the connection if it had taken one for it."
---

# Scope

Every driver, if the application leaves the loop, also by an error, or calls `return()`. An `INSERT`, `UPDATE` or `DELETE`, and a write on MongoDB, still runs to its end. A `SELECT` that writes through a function doesn't: with `stream`, MySQL and MariaDB cancel it, and its writes are undone. If the application only stops asking for rows, nobody notices

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
