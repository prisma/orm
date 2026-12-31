---
type: Position
description: "A person who changes the policies of a database must start the run with `--permit-policy-change` from the commit that is to be deployed."
x-follows-from: [POS-96283]
---

# Scope

`db migrate` and `db update` with a ref, on every target, because the run also brings the database to the contract of the ref. `db migrate` runs all pending migrations

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [The change policy and the data protection policy](../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
