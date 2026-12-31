---
type: Position
description: "After `db.close()`, a client must refuse new work at once."
---

# Scope

Every client on a SQL database that many callers share, such as one made by `postgres()`. The statements of a transaction or a call of the ORM client that has started, and work on a connection that somebody holds, aren't new work. A connection of the serverless client is the exception (POS-89130)

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
