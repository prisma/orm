---
type: Position
description: "Each operation must carry the class that says what it does to the data: `additive`, `widening`, `destructive` or `data`."
---

# Scope

Every operation on every target. `widening` changes structure without losing data, and fails if it can not keep every value. `destructive` can lose rows or values, and `data` runs what its author wrote. If the planner set the class `additive`, `widening` or `destructive`, it tells reliably whether the operation loses data

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
