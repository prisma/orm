---
type: Position
description: "A command that doesn't use the policies must work with a role that may not read them."
---

# Scope

Every command that needs no policies, such as `db verify`, and `migration status` unless one of its findings depends on them

# Presented in

* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
