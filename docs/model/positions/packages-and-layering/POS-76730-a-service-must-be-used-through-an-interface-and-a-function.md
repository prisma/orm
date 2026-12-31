---
type: Position
description: "A service must be used through an interface and a function that creates it, and its class must stay private to its package."
---

# Scope

Whatever has an inner state and a lifecycle, such as an adapter, a driver, a registry or a pool of connections. A class is exported only if another package has to extend it, or if it has private properties and occurs in an exported type

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
