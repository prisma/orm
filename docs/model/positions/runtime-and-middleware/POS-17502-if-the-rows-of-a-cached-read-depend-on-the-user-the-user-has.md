---
type: Position
description: "If the rows of a cached read depend on the user, the user has to be part of the key."
x-follows-from: [POS-426060]
---

# Scope

Every key, whether it is computed or named in the annotation. The key that the cache computes by default contains the parameters, so it is enough if the statement has the user as a parameter. Otherwise the annotation has to name a key that contains the user. The cache's option `deriveKey` can add the user only to the keys of statements such as those of the query builder: it isn't used for a call of the ORM client, nor if the annotation names a key

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
