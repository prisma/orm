---
type: Position
description: "Code that wraps a runtime and replaces its two functions for running plans also has to wrap the member `activitySource`, each activity that it starts, and the `tx` of a transaction that is opened on such an activity."
x-follows-from: [POS-74785]
---

# Scope

SQL databases, because the statements of the ORM client would otherwise go past the wrapper. Four things have to be replaced: `activitySource` itself; `query` and `execute` of each activity that it starts; the `activitySource` and `startActivity` of each activity, by which it starts further ones; and `query`, `execute` and `activitySource` of the `tx`

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
