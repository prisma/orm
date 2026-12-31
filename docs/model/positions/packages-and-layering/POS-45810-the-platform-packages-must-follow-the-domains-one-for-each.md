---
type: Position
description: "The platform packages must follow the domains: one for each family, one for each database target, and two for the framework."
---

# Scope

Every platform package. The second package of the framework is its layer `tooling` (POS-58908). There are two more differences: the ORM client for SQL is published with the SQL family (POS-33629), and the code that several targets share with the framework (POS-76319)

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
