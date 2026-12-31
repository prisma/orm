---
type: Position
description: "A successful `connect()` doesn't show that the database can be reached."
---

# Scope

Every client that has `connect`, if it has already taken on its address. Clients made by `postgres()` and clients for MySQL and MariaDB also at the first call, because they open their first connection with the first query. `connect` of the serverless client does show it

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
