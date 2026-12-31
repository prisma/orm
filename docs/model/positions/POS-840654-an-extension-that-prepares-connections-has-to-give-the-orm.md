---
type: Position
description: "An extension that prepares connections has to give the ORM client an `activitySource` of its own, whose statements run on prepared connections, too."
x-follows-from: [POS-74785, POS-644333]
---

# Scope

Extensions that extend the runtime of a SQL database. The ORM client doesn't send its statements through `query` and `execute`, so with the `activitySource` of the runtime, they would run on connections without the settings, such as the user, and without an error

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
