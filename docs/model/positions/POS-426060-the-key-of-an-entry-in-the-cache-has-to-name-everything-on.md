---
type: Position
description: "The key of an entry in the cache has to name everything on which the rows of the read depend."
---

# Scope

Every marked read, because the cache looks only at the key: whoever asks first fills the entry, and all others get those rows. A key that an application writes names, for example, the user, the tenant and the page number. A computed key contains the parameters of the statement. POS-17502 says what this means for the user

# Presented in

* [The cache](../../design/subjects/runtime-and-middleware/the-cache.md)
