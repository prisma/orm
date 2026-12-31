---
type: Position
description: "Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question."
x-follows-from: [POS-70927]
---

# Scope

The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
