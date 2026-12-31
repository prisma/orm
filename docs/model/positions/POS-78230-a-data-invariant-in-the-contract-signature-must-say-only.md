---
type: Position
description: "A data invariant in the contract signature must say only that a migration that provides it has run at least once, and not that the data still meets it."
x-follows-from: [POS-342409]
---

# Scope

Every contract space, on every target. Whether the data meets it now is found out only by the check of the operation, when this runs

# Presented in

* [Migrations](../../design/subjects/migrations.md)
* [Running a migration](../../design/subjects/migrations/running.md)
