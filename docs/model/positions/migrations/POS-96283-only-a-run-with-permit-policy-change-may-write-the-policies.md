---
type: Position
description: "Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded."
---

# Scope

`db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay

# Presented in

* [Glossary](../../../design/glossary.md)
* [Errors](../../../design/subjects/errors.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
