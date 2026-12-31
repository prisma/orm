---
type: Position
description: "The setting `accessWidening` covers the removal of row-level security, and not every operation that lets more people read or write rows."
---

# Scope

PostgreSQL. Dropping a row-level security policy counts even if it narrows access, unless a policy that the same migration creates, under the same name or generated prefix, is still there when the migration ends. Creating a row-level security policy, and replacing one by a looser one of the same name, don't count

# Presented in

* [Glossary](../../../design/glossary.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
