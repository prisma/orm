---
type: Position
description: "Each object of a tree whose kinds code tells apart must have a field `kind`, by which a single object can be recognized without a visitor."
x-follows-from: [POS-60661]
---

# Scope

Every class for a kind of node that code tells apart. Other nodes needn't have a `kind` of their own. A migration operation is recognized by its `factoryName`. In the framework's interface, `factoryName` can be any string, because extensions add operations, too

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
