---
type: Position
description: "A transaction must be finalized as unknown if the commit succeeded but a statement in it had failed."
x-follows-from: [POS-76154]
---

# Scope

SQL databases, because it depends on the database and the error which changes were kept. A statement that a middleware has stopped counts, too, and so does one that had started but not reached the driver when the commit was called, if it is refused before the database has answered the commit. A statement that is begun only after the commit was called is refused without an activity, and doesn't count. Neither does one that failed in a savepoint that was rolled back

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
