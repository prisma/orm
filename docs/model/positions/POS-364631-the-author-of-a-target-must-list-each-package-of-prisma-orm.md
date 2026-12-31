---
type: Position
description: "The author of a target must list each package of Prisma ORM that it uses a second time, as a development dependency."
x-follows-from: [POS-31174]
---

# Scope

Every target by another author, for its own build and tests, beside the peer dependency. This includes the package of the target that it extends. The author of an extension does the same (POS-876843)

# Presented in

* [Adding a database](../../design/subjects/databases/adding-a-database.md)
