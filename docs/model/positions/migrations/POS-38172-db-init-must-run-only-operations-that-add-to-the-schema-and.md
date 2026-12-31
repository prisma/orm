---
type: Position
description: "`db init` must run only operations that add to the schema, and fail if the contract needs any other, or if the signature of the application names another contract."
---

# Scope

Every run of `db init`, on every target. The contract space of an extension goes on from the contract that its signature names, also only by operations that add to the schema

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
