---
type: Position
description: "Data with more than two kinds, which several parts of the code treat in their own way, should be written as immutable classes with a visitor."
---

# Scope

Data such as operations and the nodes of trees, above all if it is written to JSON or targets add kinds to it. Services, single values, and data that only one part of the code goes through are written in a simpler form. So are objects of which a very large number is created in a tight loop, if a measurement shows that it matters

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
