---
type: Position
description: "An application must list the facade and all packages that the facade needs in its own `package.json`."
x-follows-from: [POS-42555]
---

# Scope

Every application with a facade, also for the library of its database. One that connects the parts itself lists the platform packages without a facade. `@prisma/cli-engine` isn't listed, because the `prisma` tool brings it in the version that it needs, and a line of the application's own would stay at the old one when `prisma` is updated. The exception is a Yarn project with `nmHoistingLimits: dependencies`

# Presented in

* [Glossary](../../design/glossary.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
* [What a published package contains](../../design/subjects/packages-and-layering/published-packages.md)
