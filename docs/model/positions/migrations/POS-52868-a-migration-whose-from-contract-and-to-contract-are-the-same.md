---
type: Position
description: "A migration whose `from`-contract and `to`-contract are the same must change data."
x-follows-from: [POS-58173]
---

# Scope

Every migration on every target. It needs at least one operation of the class `data`, and is refused otherwise

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
