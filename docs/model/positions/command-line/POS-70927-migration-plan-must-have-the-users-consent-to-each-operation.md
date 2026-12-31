---
type: Position
description: "`migration plan` must have the user's consent to each operation that loses data before it writes a migration."
x-serves: [PRI-139094, PRI-318604]
x-follows-from: [ASM-593849, ASM-901778]
---

# Scope

The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs

# Presented in

* [Principles](../../../design/principles.md)
* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
