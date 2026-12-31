---
type: Position
description: "Code that uses a service must not create it with `new`, or test for its class with `instanceof`."
x-follows-from: [POS-76730, POS-80590]
---

# Scope

Every service, also one whose class is exported so that another package can extend it

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
