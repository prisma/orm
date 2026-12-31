---
type: Position
description: "A transaction whose commit failed must be finalized as unknown."
x-follows-from: [ASM-855388, POS-76154]
---

# Scope

The outermost transaction on SQL databases, also if PostgreSQL has answered the commit with a rollback. A savepoint that can't be released is rolled back, and finalized as rolled back

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
