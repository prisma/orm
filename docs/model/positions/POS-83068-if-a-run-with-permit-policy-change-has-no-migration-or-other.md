---
type: Position
description: "If a run with `--permit-policy-change` has no migration or other change of the schema to make, it must run no operation, and write the policies."
x-follows-from: [POS-96283]
---

# Scope

`db migrate`, `db update` and the control API, on every target

# Presented in

* [The change policy and the data protection policy](../../design/subjects/migrations/policies.md)
