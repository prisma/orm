---
type: Position
description: "If several runtimes share a driver, none of them may close it: their owner closes the runtimes first, and then the driver, once."
---

# Scope

SQL databases, for example the two runtimes of the client for Supabase. If the application has passed its own pool, the client leaves the pool open

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
