---
type: Position
description: "If the contract doesn't have a table, `db update` must plan to drop its policies only together with the table."
x-follows-from: [ASM-207550]
---

# Scope

PostgreSQL. `db verify` doesn't report such a policy by itself either. A table of another contract space, such as that of an extension, is left alone, and so is every table that the contract doesn't have if its default control policy isn't `managed`

# Presented in

* [Row-level security on PostgreSQL](../../../design/subjects/databases/row-level-security.md)
