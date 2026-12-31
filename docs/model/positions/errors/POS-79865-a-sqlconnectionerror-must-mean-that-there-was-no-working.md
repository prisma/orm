---
type: Position
description: "A `SqlConnectionError` must mean that there was no working connection."
x-follows-from: [POS-99698]
---

# Scope

Every SQL database: the server couldn't be reached, or the connection broke. On SQLite, it also means that the database is locked. If the server answers and refuses the connection, this is a `SqlQueryError`. If the serverless client for PostgreSQL can't open its connection, the error is `DRIVER.CONNECTION_FAILED` instead

# Presented in

* [Errors](../../../design/subjects/errors.md)
