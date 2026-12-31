---
type: Position
description: "`contract infer` and `contract print` must write a convenience type wherever one fits, and only the arguments that differ from the defaults."
---

# Scope

Every column for whose type the target or an extension of the config has a name in the source. If no convenience type fits, they write the explicit type. If `contract infer` finds columns whose type nobody knows, or for which there is no name to write, such as `tsquery`, it fails, names all such columns and writes no schema

# Presented in

* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
