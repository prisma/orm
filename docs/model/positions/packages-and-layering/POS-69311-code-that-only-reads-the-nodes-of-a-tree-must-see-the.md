---
type: Position
description: "Code that only reads the nodes of a tree must see the framework's interface and the concrete classes, and not the abstract base, and code outside a target must see migration operations only through the framework's interface."
x-follows-from: [POS-57720]
---

# Scope

Trees and migration operations. The base of a family is exported so that targets can extend it

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
