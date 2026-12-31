---
type: Position
description: "If two extensions bring a function with the same name for the same type, Prisma ORM must refuse the combination and name both."
x-follows-from: [POS-37567, POS-389454]
---

# Scope

Query functions and aggregates, when a command loads the config and when the client starts. The same applies to two functions for lists, and if one of the two has no `self`. An aggregate and a query function of the same name are refused for any types, even if one extension brings both. Two methods under `using` with the same name for the same model are refused when the client starts, and are a type error when called

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
