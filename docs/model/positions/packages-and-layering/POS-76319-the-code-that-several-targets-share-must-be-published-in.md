---
type: Position
description: "The code that several targets share must be published in `@prisma/orm-framework`."
x-follows-from: [POS-42555, POS-45810]
---

# Scope

The code in `packages/3-targets/0-shared`, such as the logic for dates and decimal numbers. The package of every target depends on the framework, so there is one copy

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
