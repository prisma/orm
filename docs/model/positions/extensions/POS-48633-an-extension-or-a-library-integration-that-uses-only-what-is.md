---
type: Position
description: "An extension or a library integration that uses only what is Generally Available must accept all later releases of the same major version of Prisma ORM."
x-follows-from: [POS-12519]
---

# Scope

Every extension and library integration that Prisma publishes, from the release on that has everything it needs. The exception is a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. For those of others, it is a recommendation, because their maintainers decide

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
