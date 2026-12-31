---
type: Position
description: "An extension that Prisma publishes must be called `@prisma/orm-extension-<name>`."
x-follows-from: [POS-31891]
---

# Scope

Prisma's own extensions, except those for contrib modules of PostgreSQL. The trusted ones are in `@prisma/orm-postgres-contrib` (POS-55262), and the others in a second package (POS-18159)

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
