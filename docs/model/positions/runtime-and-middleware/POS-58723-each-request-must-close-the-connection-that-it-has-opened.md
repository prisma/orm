---
type: Position
description: "Each request must close the connection that it has opened with the serverless client when it ends."
x-follows-from: [POS-56561]
---

# Scope

PostgreSQL. `await using` does this when the block ends

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
