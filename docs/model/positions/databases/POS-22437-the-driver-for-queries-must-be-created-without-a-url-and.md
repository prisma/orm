---
type: Position
description: "The driver for queries must be created without a URL and without reading the environment, and get the database later through `connect`."
---

# Scope

Every driver in an application. `connect` takes a URL, or a pool or client that the application already has, whatever this driver accepts. The driver for the commands connects in its `create()`

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
