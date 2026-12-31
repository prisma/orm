---
type: Position
description: "An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values."
x-follows-from: [POS-19262]
---

# Scope

Every operation of a plan or a recorded migration, on every target

# Presented in

* [Glossary](../../../design/glossary.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
