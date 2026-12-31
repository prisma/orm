---
type: Position
description: "A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has."
x-follows-from: [POS-96283]
---

# Scope

`db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. The error is `MIGRATION.POLICY_MISMATCH`. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared

# Presented in

* [Glossary](../../../design/glossary.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
