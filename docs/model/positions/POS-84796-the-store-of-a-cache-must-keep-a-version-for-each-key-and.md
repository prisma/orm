---
type: Position
description: "The store of a cache must keep a version for each key, and raise it each time a write or the application has the key removed."
---

# Scope

Every store, also for keys without an entry. It doesn't raise the version when an entry expires or makes room for another. One that groups entries also keeps a version for each group
