---
type: Position
description: "Whoever reviews a pull request has to look for a data invariant that is missing in a ref, and for one that has gone from it."
x-follows-from: [POS-30677, POS-231339]
---

# Scope

Every ref of an environment. A migration that changes only data needs its id there. If an id has gone, a database that never had this change of data, such as a restored copy, will pass a deploy without it

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
