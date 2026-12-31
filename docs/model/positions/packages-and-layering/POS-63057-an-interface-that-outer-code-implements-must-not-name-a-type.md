---
type: Position
description: "An interface that outer code implements must not name a type that only one implementation needs."
x-follows-from: [POS-77339]
---

# Scope

Every interface by which inner code calls something further out. Each type in it should be one that the caller uses

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
