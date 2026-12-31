---
type: Position
description: "An application should have the cache keep only reads of which old rows do no harm for a while."
x-follows-from: [POS-97741]
---

# Scope

Every read. A write can miss an entry, which then stays until its time is over, so a decision such as a payment on a balance must not rest on a marked read. The cache gains most with a read that is sent often and for which each write that changes its rows is easy to name

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
