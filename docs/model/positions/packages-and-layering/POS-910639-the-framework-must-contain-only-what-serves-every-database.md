---
type: Position
description: "The framework must contain only what serves every database."
x-serves: [PRI-852760]
---

# Scope

All code in `packages/1-framework`: its own work, such as the commands, and the interfaces that each target or family fills in (POS-97898). A helper that several targets call isn't one of these, even if every target uses it (POS-91310)

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
