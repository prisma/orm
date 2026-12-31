---
type: Position
description: "If the driver fetches the rows of a query while the application reads them, a loop over them must not await another statement or a nested transaction on the same connection."
---

# Scope

PostgreSQL with the option `cursor`, and MySQL and MariaDB with the option `stream`, in a transaction and on a connection that somebody holds. On PostgreSQL also on a connection of the serverless client, and on a client that was given a single client of the library `pg`. The other statement waits for the loop, and the loop for the statement, so neither ends. If it isn't awaited in the loop, it runs after the loop. The commit or rollback of a transaction that was begun by hand doesn't wait: the driver closes the query first. Elsewhere, a client with a pool takes a second connection, if its pool allows more than one. If it allows only one, the other statement fails when the time limit for getting a connection has passed

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
