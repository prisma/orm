---
type: Position
description: "`connect` must return the client's runtime, after waiting for another call that is just connecting the client."
---

# Scope

Every client that has `connect`, so not the client for Supabase. The `connect` of the serverless client returns a new connection instead

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
