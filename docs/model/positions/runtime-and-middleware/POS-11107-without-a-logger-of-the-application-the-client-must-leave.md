---
type: Position
description: "Without a logger of the application, the client must leave out messages at debug level."
x-follows-from: [POS-55053]
---

# Scope

Every client on every database. A logger that the application passes gets them, too, if it has a method for them

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
