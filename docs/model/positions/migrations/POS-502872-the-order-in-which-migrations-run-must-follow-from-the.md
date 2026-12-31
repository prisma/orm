---
type: Position
description: "The order in which migrations run must follow from the contracts at which they start and end, and never from numbers or dates in the names of their folders."
x-follows-from: [POS-58173]
---

# Scope

Every migration of a contract space, on every target. Which migrations a database gets depends on the contract in its signature, so two databases can get different ones. The contract spaces of extensions come before that of the application (POS-71322)

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
