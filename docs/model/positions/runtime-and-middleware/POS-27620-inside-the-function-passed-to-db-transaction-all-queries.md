---
type: Position
description: "Inside the function passed to `db.transaction`, all queries have to go through `tx`."
x-follows-from: [ASM-138878]
---

# Scope

SQL databases. A query sent through `db` runs outside of the transaction if the client's pool has another connection. If the pool has only one, it waits for it and fails. On SQLite, where the driver opens a connection of its own for each transaction, it also runs outside, and a write can fail because the open transaction keeps the database locked. On a PostgreSQL client with a single connection and no pool, which is a connection of the serverless client or a client that was given a single client of the library `pg`, it runs inside the transaction, or waits forever if it needs a connection of its own

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
* [Transactions](../../../design/subjects/runtime-and-middleware/transactions.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
