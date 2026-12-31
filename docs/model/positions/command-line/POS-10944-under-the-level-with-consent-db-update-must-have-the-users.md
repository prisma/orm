---
type: Position
description: "Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything."
x-serves: [PRI-139094]
x-follows-from: [POS-872284]
---

# Scope

The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 307: No recovery resets or drops a database](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
