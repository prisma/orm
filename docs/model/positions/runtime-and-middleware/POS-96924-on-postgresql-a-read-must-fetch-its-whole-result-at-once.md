---
type: Position
description: "On PostgreSQL, a read must fetch its whole result at once, unless the application sets the option `cursor`, with which the driver fetches the rows in batches."
x-follows-from: [ASM-341324]
---

# Scope

Clients made by `postgres()` and `postgresServerless()`, and the client for Supabase. A batch has 100 rows if the application names no size

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
