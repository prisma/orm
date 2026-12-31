---
type: Position
description: "The first query must connect the client by itself, so that nobody has to call `connect` before."
---

# Scope

Every client that was created with the address of its database. The serverless client is the exception: each request opens a connection with `connect`

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
