---
type: Position
description: "The plane of code must say whether the code belongs to commands, to the running application, or to both."
---

# Scope

All code under `packages/`. The control plane has the code for commands, which emit a contract, and plan and run migrations. The execution plane builds and runs queries in the application. The shared plane has what both need. `architecture.config.json` calls the first two `migration` and `runtime`

# Presented in

* [Packages and layering](../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../design/subjects/packages-and-layering/where-the-code-stands.md)
