---
type: Position
description: "An extension must build on those of Prisma ORM's published platform packages that it needs, and never on a package named `@internal/…`."
---

# Scope

Every extension outside of Prisma ORM's repository. The platform packages are `@prisma/orm-framework`, `@prisma/orm-toolchain`, and those of a family or a target. An extension that works with every database, such as a cache, needs none for a family or a target

# Presented in

* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
