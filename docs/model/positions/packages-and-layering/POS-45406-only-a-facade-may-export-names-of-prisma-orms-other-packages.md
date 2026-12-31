---
type: Position
description: "Only a facade may export names of Prisma ORM's other packages."
---

# Scope

Every published package. An exception needs a reason: a file that Prisma ORM has written or another product of ours imports the name there, a target builds on another one, or a config that connects the parts itself imports the generic `defineConfig`. A page of the documentation website that uses the name there is a reason only until the page is changed. Documentation in this repository is no reason. Every facade and extension also exports `NonExhaustive` and `FutureCase` (POS-67135). A name of a library from somebody else isn't affected

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
