---
type: Position
description: "An extension, a target and an adapter must each state from which of its published modules its types are imported."
x-follows-from: [POS-37223]
---

# Scope

Everything that adds types to `contract.d.ts`. A facade replaces the module of its target and adapter by its own, because the application imports from the facade

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
