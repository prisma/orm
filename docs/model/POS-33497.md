---
type: Position
description: "A store has to remember a raised version for as long as a read can take."
---

# Scope

Every store. The one that comes with the cache remembers it for the lifetime of an entry, so a read that takes even longer can still store old rows
