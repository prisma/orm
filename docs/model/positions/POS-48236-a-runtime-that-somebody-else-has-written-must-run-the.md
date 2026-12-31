---
type: Position
description: "A runtime that somebody else has written must run the lifecycle events and interceptors of the application's middleware, and call the middleware in the order in which it is registered."
x-follows-from: [POS-54252]
---

# Scope

Every runtime that isn't Prisma ORM's own. ADR 271 has the events and the interceptors

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
