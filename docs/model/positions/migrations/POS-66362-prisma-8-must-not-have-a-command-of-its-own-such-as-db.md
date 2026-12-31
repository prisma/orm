---
type: Position
description: "Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref."
---

# Scope

Every target. `migration ref policy` changes only the file of a ref

# Presented in

* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
