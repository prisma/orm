---
type: Position
description: "A SQL driver must check that a connection of a pool is alive before it sends a statement on it, if the connection was idle for a while."
x-follows-from: [POS-15191]
---

# Scope

Drivers with a pool. Each driver decides after how long, for example after a second on PostgreSQL. No option turns the check off

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
