---
type: Position
description: "A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses."
x-follows-from: [POS-19603]
---

# Scope

`db migrate` and a Composer deploy need `migrate`. `db init`, `db update` and `db sign` need `reconcile`. A dry run is refused like the run itself. The error is `MIGRATION.CHANGE_POLICY_FORBIDS`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. The only exception is `db sign --force` (POS-74780)

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [ADR 307: No recovery resets or drops a database](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
