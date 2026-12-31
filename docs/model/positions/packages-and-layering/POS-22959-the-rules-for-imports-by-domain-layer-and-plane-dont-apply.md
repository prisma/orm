---
type: Position
description: "The rules for imports by domain, layer and plane don't apply to examples, integration tests and scripts."
x-follows-from: [POS-97040]
---

# Scope

Code that uses many layers and isn't part of an internal package. An example still imports only published packages, as an application does

# Presented in

* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
