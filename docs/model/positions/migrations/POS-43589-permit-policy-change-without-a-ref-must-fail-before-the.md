---
type: Position
description: "`--permit-policy-change` without a ref must fail before the command connects."
x-follows-from: [POS-96283]
---

# Scope

`db migrate`, `db update` and the control API. A ref that declares no policies is accepted, and changes nothing

# Presented in

* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
