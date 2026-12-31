---
type: Position
description: "Each run of a prepared statement must name where it is to run: on the client's runtime, on a connection, or in a transaction."
x-serves: [PRI-318604]
---

# Scope

Every run, with `query` and with `execute`. On Supabase, the client for a role takes the place of the runtime. On MongoDB, only the runtime

# Presented in

* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
