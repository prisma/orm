---
type: Position
description: "The serverless client must hold no database connection itself, and each request that sends a query must open its own."
x-follows-from: [ASM-218821, ASM-317453]
---

# Scope

PostgreSQL, with `postgresServerless`, for platforms that run code for each request, such as Cloudflare Workers

# Presented in

* [Glossary](../../../design/glossary.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
