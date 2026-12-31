---
type: Position
description: "A request that needs no query should be answered before `connect` of the serverless client is called."
x-follows-from: [POS-95993]
---

# Scope

PostgreSQL, because `connect` opens a database connection even if no query follows

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
