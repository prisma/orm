---
type: Position
description: "MongoDB's driver may send a read or a write again, by MongoDB's own protocol."
---

# Scope

Retryable reads and retryable writes on MongoDB, because the server makes them safe. The ORM client doesn't send an `upsert` again after a duplicate key

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
