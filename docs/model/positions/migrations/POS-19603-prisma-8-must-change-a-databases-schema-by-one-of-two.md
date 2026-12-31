---
type: Position
description: "Prisma 8 must change a database's schema by one of two strategies only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them."
---

# Scope

The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema

# Presented in

* [Principles](../../../design/principles.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 307: No recovery resets or drops a database](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
