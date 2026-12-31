---
type: Position
description: "If two packages can't work together, the application must learn it when it installs them, when a command loads its config or when it starts, and not from a wrong result."
x-follows-from: [ASM-116609]
x-serves: [PRI-245748]
---

# Scope

Extensions and Prisma ORM's packages, in most cases. Two methods under `using` with the same name are refused only when the client starts, not by a command. A plain value as the first argument of a call through `fns` can be refused only when the call runs (POS-19707), or go to another function without an error after the application has added an extension (POS-41102)

# Presented in

* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
