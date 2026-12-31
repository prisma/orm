---
type: Position
description: "A team should read a warning of its package manager about a peer dependency on one of Prisma ORM's packages, because it can mean that the versions don't fit together."
x-follows-from: [POS-42555]
---

# Scope

Applications with pnpm, Yarn or Bun, which print a warning and go ahead, while npm refuses to install. The warning about `@prisma/cli-engine` is harmless

# Presented in

* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
