---
type: Position
description: "On MongoDB, the planner must refuse a plan in which one operation writes what another one reads."
x-follows-from: [ASM-500657]
---

# Scope

MongoDB, in `migration plan` and `db update`, because a run that stopped halfway is repeated without a transaction. The author makes two changes of the contract instead, and brings the first to the database before the second

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
