---
type: Position
description: "If a later release adds a name to the target or to one of Prisma's own extensions where neither it nor the extension's can give way, the client must refuse to start until the extension has renamed its own."
x-follows-from: [POS-43473, POS-59886, POS-600574]
---

# Scope

SQL databases: two functions for the same type, two functions for lists, or a function without `self`; two aggregates for the same type of input; an aggregate beside a function of this name, except an aggregate of the target beside a function of the extension; and two methods under `using` for the same model. A command that loads the config refuses it, too, except for the methods under `using`

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
