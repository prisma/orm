---
type: Position
description: "A result that was stored for one user must not reach another: a middleware that keeps results must leave out reads on a connection that somebody holds, unless it knows that no setting of the connection decides what they return."
x-follows-from: [POS-35400]
---

# Scope

Every middleware like the cache. On Supabase, all queries for a user run on such a connection

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
