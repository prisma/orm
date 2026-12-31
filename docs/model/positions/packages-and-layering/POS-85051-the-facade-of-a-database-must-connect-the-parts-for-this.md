---
type: Position
description: "The facade of a database must connect the parts for this database, and offer everything that the code of an application needs from them."
---

# Scope

Every facade. An application imports from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, in code that does the work of an extension, if it replaces a part, such as the adapter, or in a test that calls the planner or the runner for migrations by hand. Two classes are missing in it so far (POS-441814)

# Presented in

* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
