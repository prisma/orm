---
type: Position
description: "Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository."
x-follows-from: [ASM-354302, ASM-727160]
---

# Scope

Every target. A ref only declares which policies its database should have

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 307: No recovery resets or drops a database](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
