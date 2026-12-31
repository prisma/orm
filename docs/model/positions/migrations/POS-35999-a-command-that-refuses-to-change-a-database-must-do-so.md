---
type: Position
description: "A command that refuses to change a database must do so before it runs the first operation on the user's schema."
---

# Scope

Every command that changes a database, on every target, whatever the reason: a policy, a signature outside the migration graph, a migration whose files don't agree, or a capability that the server lacks. Prisma's own tables may have been brought up to date before. What a run finds only while it runs is a failure and no refusal

# Presented in

* [Running a migration](../../../design/subjects/migrations/running.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
