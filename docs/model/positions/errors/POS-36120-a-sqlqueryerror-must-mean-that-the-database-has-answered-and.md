---
type: Position
description: "A `SqlQueryError` must mean that the database has answered and has refused something."
x-follows-from: [POS-99698]
---

# Scope

Every SQL database. Mostly this is a statement. On PostgreSQL, MySQL and MariaDB, it can also be the connection, for example because the password is wrong, the database doesn't exist or too many connections are open. If the serverless client for PostgreSQL can't open its connection, the error is `DRIVER.CONNECTION_FAILED` instead

# Presented in

* [Errors](../../../design/subjects/errors.md)
