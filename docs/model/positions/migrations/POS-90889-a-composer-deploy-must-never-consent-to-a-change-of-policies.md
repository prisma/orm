---
type: Position
description: "A Composer deploy must never consent to a change of policies."
x-follows-from: [POS-96283]
---

# Scope

Every deploy with Composer to a ref whose policies differ from the database's. A person runs `db migrate --to <ref> --permit-policy-change`, or `db update --to <ref> --permit-policy-change` if the ref doesn't permit `migrate`

# Presented in

* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
