---
type: Position
description: "The policies of a database apply to every contract space that a command changes."
---

# Scope

Every target. The signature of an extension's contract space carries no policies. The one exception is POS-25785: `db init` and `db update` run the migrations of an extension also in a database that permits only `reconcile`

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
