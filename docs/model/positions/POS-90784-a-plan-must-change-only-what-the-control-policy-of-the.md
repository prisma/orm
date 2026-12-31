---
type: Position
description: "A plan must change only what the control policy of the contract says that Prisma manages."
---

# Scope

Every target, in `migration plan`, `db init` and `db update`. The policy `tolerated` allows to create a missing table, enum or schema, and never to change an existing one

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
* [The change policy and the data protection policy](../../design/subjects/migrations/policies.md)
