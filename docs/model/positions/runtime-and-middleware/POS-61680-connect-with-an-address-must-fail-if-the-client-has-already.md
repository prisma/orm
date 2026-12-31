---
type: Position
description: "`connect` with an address must fail if the client has already taken on one or is just doing so, even if both are the same."
x-follows-from: [POS-29388]
---

# Scope

Every client that has `connect`, so not the client for Supabase, because whether two addresses mean the same database can't be told reliably. The serverless client opens a new connection each time

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
