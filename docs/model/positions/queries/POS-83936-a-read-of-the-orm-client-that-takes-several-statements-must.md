---
type: Position
description: "A read of the ORM client that takes several statements must open no transaction of its own, so each statement sees what is stored at its moment."
x-serves: [PRI-318604]
---

# Scope

Reads with `include` that load each relation with a query of its own. If the application has opened a transaction, the statements run in it. An application that needs one state for all of them opens one at the level *repeatable read*, or on SQLite, which has only the level *serializable*, any transaction

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
