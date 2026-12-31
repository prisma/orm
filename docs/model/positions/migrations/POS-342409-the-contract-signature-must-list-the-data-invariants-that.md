---
type: Position
description: "The contract signature must list the data invariants that the migrations run in the database have provided."
---

# Scope

Every contract space, on every target. The contract lists no data, so it can't show whether a change of data was made. `db migrate` writes the ids after each migration, also after one that changes the schema as well. `db sign` never adds one (POS-89728)

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
