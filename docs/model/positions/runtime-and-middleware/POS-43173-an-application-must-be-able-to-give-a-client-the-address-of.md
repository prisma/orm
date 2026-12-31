---
type: Position
description: "An application must be able to give a client the address of its database either as an option of the client or to `connect`."
---

# Scope

Every client on every database, with two exceptions: the serverless client takes the address only with `connect`, and the client for Supabase only as an option, because it has no `connect`

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
