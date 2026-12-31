---
type: Position
description: "An entry in a registry of types must stand in a module that every program loads which needs it."
x-follows-from: [POS-74807]
---

# Scope

Every registry that packages extend with `declare module`. Otherwise the types are missing in some programs, without any error. This also happens in an application that loads only a library which uses the types inside its functions, because the library's declaration file doesn't import the module

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
