---
type: Position
description: "An application must list the facade and all packages that the facade needs in its own `package.json`."
---

# Scope

Every application with a facade, also for the library of its database. One that connects the parts itself lists the platform packages without a facade. `@prisma/cli-engine` isn't listed, because the `prisma` tool brings it, except in a Yarn project with `nmHoistingLimits: dependencies`

# Presented in

* [Glossary](../../design/glossary.md)
