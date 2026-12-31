---
type: Position
description: "Prisma ORM must refuse a path, a URL or an empty text in place of a module's name in the config."
x-follows-from: [POS-83322]
---

# Scope

The modules from which generated files import, because these files are written into several folders. A name that is private to the application's package, such as `#contract-types`, is accepted

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
