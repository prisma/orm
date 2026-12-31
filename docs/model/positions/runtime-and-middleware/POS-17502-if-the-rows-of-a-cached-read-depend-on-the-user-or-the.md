---
type: Position
description: "If the rows of a cached read depend on the user or the tenant, the key has to name this user or tenant."
x-follows-from: [POS-52851, POS-426060]
---

# Scope

Every key, whether it is computed or named in the annotation, because one user or tenant (one customer of a multi-tenant application) otherwise gets the rows of another. A computed key contains the parameters, so it is enough if the application itself writes the user or the tenant into the query as a parameter. A condition that middleware adds doesn't protect a cached read: a call of the ORM client is answered before there is a statement, and the computed key may lack the condition. The annotation then has to name a key that contains the user or the tenant. The cache's option `deriveKey` can't replace this: it isn't used for a call of the ORM client, nor if the annotation names a key

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
