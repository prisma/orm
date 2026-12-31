---
type: Position
description: "Every query on a connection of the serverless client has to be awaited before the block that closes the connection ends."
x-follows-from: [POS-85409, POS-89130]
---

# Scope

PostgreSQL. A result that is read only later, such as that of `all()`, is refused then. Calls that start at once, such as `first()`, still finish, so the mistake can stay hidden

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
