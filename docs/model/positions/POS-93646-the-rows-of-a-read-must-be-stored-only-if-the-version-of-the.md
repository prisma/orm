---
type: Position
description: "The rows of a read must be stored only if the version of the key is still the same as when the read began."
---

# Scope

Every store, so that a slow read doesn't bring back old rows. In a store that groups entries, the versions of the groups that the read names must be the same, too

# Presented in

* [The cache](../../design/subjects/runtime-and-middleware/the-cache.md)
