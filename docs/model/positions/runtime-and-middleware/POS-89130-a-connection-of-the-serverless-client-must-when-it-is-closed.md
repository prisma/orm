---
type: Position
description: "A connection of the serverless client must, when it is closed, still accept new queries until nothing has been running for a moment, and refuse what begins after that."
x-follows-from: [POS-76795]
---

# Scope

PostgreSQL, because all work on such a connection belongs to one request, and a chain of queries can then finish. Nobody should rely on how long the moment is

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
