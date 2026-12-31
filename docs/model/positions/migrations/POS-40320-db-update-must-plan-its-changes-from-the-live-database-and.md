---
type: Position
description: "`db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration."
---

# Scope

The application's contract space, on every target. The contract space of an extension is excepted: `db update` changes it by the extension's migrations

# Presented in

* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Refs](../../../design/subjects/migrations/refs.md)
