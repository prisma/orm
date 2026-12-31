---
type: Position
description: "Prisma ORM doesn't detect it if code on a connection of the serverless client sends a query through `db` inside a transaction, or during a loop over rows that are fetched in batches, so the application has to avoid both."
x-follows-from: [POS-14417, POS-27620]
---

# Scope

PostgreSQL. The connection has only one database connection, so the query can end up in the transaction, or the request waits forever

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
