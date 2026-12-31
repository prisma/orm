---
type: Position
description: "Aborting a query by its `AbortSignal` doesn't cancel a statement that was already sent to the database."
---

# Scope

Every query to which a signal was given, on every database. So a write that was aborted may still be stored, even if the application gets an error. The exception is a read whose rows the driver fetches while the application reads them, as with `cursor` on PostgreSQL or `stream` on MySQL and MariaDB: if it is aborted between two rows, the driver ends it, as when the application leaves the loop early. An `INSERT`, `UPDATE` or `DELETE` that returns rows still runs to its end

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
