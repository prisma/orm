---
type: Position
description: "A client can't change its database once it has taken on an address, with the first query, the first `connect` or the first `db.runtime()`."
---

# Scope

Every client on every database, except the serverless client: it takes on no address itself, and each `connect` opens a connection to the address that it is given. The client for Supabase has neither `connect` nor `runtime()`, and takes on its address with the first query. If the first `connect` has failed, a client for MySQL, MariaDB, SQLite or MongoDB can try again

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
