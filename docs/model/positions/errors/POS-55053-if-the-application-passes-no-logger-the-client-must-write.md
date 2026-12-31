---
type: Position
description: "If the application passes no logger, the client must write errors, warnings and information to the console."
---

# Scope

Every client on every database. Debug events are dropped, because they come with every statement. An application that wants silence passes a logger whose methods do nothing

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
