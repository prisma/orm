---
type: Position
description: "A transaction must be finalized as committed if the commit succeeded and no statement in it had failed."
x-follows-from: [POS-76154]
---

# Scope

SQL databases. A statement that failed in a savepoint that was rolled back doesn't count, and neither does one whose reading was stopped, unless closing its rows has failed

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
