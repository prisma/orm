---
type: Position
description: "An application whose process serves many requests should create its client once and share it between them."
---

# Scope

Applications on a server that runs for a long time. The driver keeps a pool of connections, except on SQLite, or if the application has passed a single client of `pg`. On a platform that runs code for each request, an application with PostgreSQL uses the serverless client instead

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Creating and closing a client](../../design/subjects/runtime-and-middleware/client.md)
* [Supported platforms](../../design/subjects/supported-platforms.md)
