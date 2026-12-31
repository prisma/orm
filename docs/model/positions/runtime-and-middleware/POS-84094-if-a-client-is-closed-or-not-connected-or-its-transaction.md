---
type: Position
description: "If a client is closed or not connected, or its transaction has ended, a method that returns a promise or a result must report this through it, and not throw at the call."
---

# Scope

Every client on every database. A method that returns a plain value throws, such as `db.runtime()` on a SQL database. On MongoDB, `db.runtime()` returns a promise, which rejects

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
