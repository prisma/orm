---
type: Position
description: "Every facade and every extension must export the types `NonExhaustive` and `FutureCase` of the framework from each of its entry points."
x-follows-from: [POS-45406]
---

# Scope

Prisma's own facades and extensions. An extension by somebody else must do so if it gives applications a value from one of Prisma ORM's open sets, such as an error code. Platform packages don't do it

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
