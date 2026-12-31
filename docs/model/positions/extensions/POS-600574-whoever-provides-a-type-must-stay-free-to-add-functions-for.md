---
type: Position
description: "Whoever provides a type must stay free to add functions for it in a later release, even if an extension then has to rename its own function."
---

# Scope

Types of the target and of Prisma's own extensions, on SQL databases, only where neither name can give way (POS-40765). An extension that puts its own name in front of its functions avoids the clash (POS-91747)

# Presented in

* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
