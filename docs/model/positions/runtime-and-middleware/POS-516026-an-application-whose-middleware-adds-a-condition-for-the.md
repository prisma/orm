---
type: Position
description: "An application whose middleware adds a condition for the tenant should write a key that names the tenant for each cached read, and not rely on the computed key."
x-follows-from: [POS-17502]
---

# Scope

SQL databases, for example a multi-tenant application that keeps the data of its customers apart. For a call of the ORM client, the computed key may lack a condition or a value that only a middleware adds. For a query of the query builder, the condition is added, but with a key that the application has written, the cache returns what it has under this key

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
