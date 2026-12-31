---
type: Position
description: "Each target must decide from the structure of an operation, and never from its label, whether the setting `accessWidening` covers it."
---

# Scope

Every operation of a plan or a recorded migration, except raw SQL and data transforms, whose content isn't read. On PostgreSQL, the setting covers the operations that disable row-level security or drop a row-level security policy that the same migration doesn't replace. On the other targets, it covers none

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
