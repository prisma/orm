---
type: Position
description: "`connect()` without an address must be callable at any time and any number of times, until the client is closed."
x-follows-from: [POS-33961]
---

# Scope

Every client that has `connect` and was given an address, so not the client for Supabase. If a client for PostgreSQL has failed to take on its address, every later call fails with the same error. The serverless client opens a new connection with each `connect`, which always needs an address

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
