---
type: Position
description: "Only the policies that a database records may say which changes are permitted on it, and never whether it is production."
x-follows-from: [ASM-727160]
---

# Scope

Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
